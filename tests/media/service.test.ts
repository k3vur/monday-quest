import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { appCounters, games, screenshots } from "../../src/server/db/schema";
import type { DB } from "../../src/server/db/client";
import {
  findScreenshotFileRow,
  hasScreenshotFileRow,
  listGameScreenshots,
  removeScreenshot,
} from "../../src/server/media/service";
import { saveMedia } from "../../src/server/media/store";
import { createTestDb } from "../helpers/db";
import { PNG } from "./fixtures";

let tempDir: string;
let previousDataDir: string | undefined;

beforeEach(async () => {
  previousDataDir = process.env.DATA_DIR;
  tempDir = await mkdtemp(join(tmpdir(), "gb-media-service-"));
  process.env.DATA_DIR = tempDir;
});

afterEach(async () => {
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
  await rm(tempDir, { recursive: true, force: true });
});

function seedGame(db: DB, id = "game-1"): void {
  db.insert(games).values({ id, title: "Test Game", createdBy: "user-1" }).run();
}

async function seedScreenshot(db: DB, gameId = "game-1", uploadedBy = "user-1") {
  const filename = "shot-1.png";
  await saveMedia(gameId, filename, PNG.contentType, PNG.bytes);
  db.insert(screenshots)
    .values({
      id: "shot-1",
      gameId,
      filename,
      contentType: PNG.contentType,
      bytes: PNG.bytes.byteLength,
      caption: "",
      uploadedBy,
    })
    .run();
  return { filename, contentType: PNG.contentType, bytes: PNG.bytes.byteLength };
}

describe("media listing and deletion", () => {
  it("lists imported screenshots with authenticated media URLs", async () => {
    const db = createTestDb();
    seedGame(db);
    const stored = await seedScreenshot(db);

    const listed = await listGameScreenshots(db, "game-1");

    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: "shot-1",
      filename: stored.filename,
      url: `/media/game-1/${stored.filename}`,
      // Full images serve both roles; no separate thumbnail variant exists.
      thumbUrl: `/media/game-1/${stored.filename}`,
      uploadedBy: "user-1",
    });
    expect(Number.isNaN(Date.parse(listed[0]?.createdAt ?? ""))).toBe(false);
  });

  it("allows only the importer or an admin to delete", async () => {
    const db = createTestDb();
    seedGame(db);
    const stored = await seedScreenshot(db);
    const fullPath = join(tempDir, "media", "game-1", stored.filename);

    await expect(
      removeScreenshot(db, "shot-1", {
        id: "user-2",
        name: "Other",
        isAdmin: false,
        sessionVersion: 0,
      }),
    ).rejects.toThrow(/imported a screenshot or an admin/i);
    expect(await db.select().from(screenshots).get()).toBeDefined();
    expect(existsSync(fullPath)).toBe(true);

    await removeScreenshot(db, "shot-1", {
      id: "user-1",
      name: "Importer",
      isAdmin: false,
      sessionVersion: 0,
    });
    expect(await db.select().from(screenshots).all()).toHaveLength(0);
    expect(existsSync(fullPath)).toBe(false);
  });

  it("decrements the media-bytes counter when a screenshot row is deleted", async () => {
    const db = createTestDb();
    seedGame(db);
    const stored = await seedScreenshot(db);
    db.insert(appCounters)
      .values({ name: "media_bytes", value: stored.bytes })
      .run();

    await removeScreenshot(db, "shot-1", {
      id: "user-1",
      name: "Importer",
      isAdmin: false,
      sessionVersion: 0,
    });

    expect(
      await db
        .select()
        .from(appCounters)
        .where(sql`${appCounters.name} = 'media_bytes'`)
        .get(),
    ).toMatchObject({ value: 0 });
  });

  it("requires a matching screenshot row for files and legacy thumb URLs", async () => {
    const db = createTestDb();
    seedGame(db);
    const stored = await seedScreenshot(db);

    expect(await hasScreenshotFileRow(db, "game-1", stored.filename)).toBe(true);
    // voting's mediaThumbUrl still produces `<file>_t.webp` for non-webp names.
    expect(await hasScreenshotFileRow(db, "game-1", `${stored.filename}_t.webp`)).toBe(true);
    expect((await findScreenshotFileRow(db, "game-1", "shot-1.png_t.webp"))?.filename).toBe(
      stored.filename,
    );
    expect(await hasScreenshotFileRow(db, "game-1", "orphan.webp")).toBe(false);
    expect(await hasScreenshotFileRow(db, "other-game", stored.filename)).toBe(false);
  });

  it("maps legacy webp thumbnail aliases back to the full image row", async () => {
    const db = createTestDb();
    seedGame(db);
    db.insert(screenshots)
      .values({
        id: "legacy-1",
        gameId: "game-1",
        filename: "01ABC.webp",
        caption: "",
        uploadedBy: "user-1",
      })
      .run();

    expect(await hasScreenshotFileRow(db, "game-1", "01ABC.webp")).toBe(true);
    expect(await hasScreenshotFileRow(db, "game-1", "01ABC_t.webp")).toBe(true);
  });

  it("keeps the row when file removal fails so deletion can be retried", async () => {
    const db = createTestDb();
    seedGame(db);
    const stored = await seedScreenshot(db);
    const user = { id: "user-1", name: "Importer", isAdmin: false, sessionVersion: 0 };
    const fullPath = join(tempDir, "media", "game-1", stored.filename);

    await expect(
      removeScreenshot(db, "shot-1", user, {
        removeFiles: async () => {
          throw new Error("unlink failed");
        },
      }),
    ).rejects.toThrow(/unlink failed/);
    expect(await db.select().from(screenshots).all()).toHaveLength(1);
    expect(existsSync(fullPath)).toBe(true);

    await removeScreenshot(db, "shot-1", user);
    expect(await db.select().from(screenshots).all()).toHaveLength(0);
    expect(existsSync(fullPath)).toBe(false);
  });

  it("keeps a retryable row when the DB delete fails after file removal", async () => {
    const db = createTestDb();
    seedGame(db);
    const stored = await seedScreenshot(db);
    const user = { id: "user-1", name: "Importer", isAdmin: false, sessionVersion: 0 };
    const fullPath = join(tempDir, "media", "game-1", stored.filename);
    db.run(sql`
      CREATE TRIGGER fail_screenshot_delete BEFORE DELETE ON screenshots
      BEGIN SELECT RAISE(ABORT, 'delete failed'); END
    `);

    await expect(removeScreenshot(db, "shot-1", user)).rejects.toThrow();
    expect(await db.select().from(screenshots).all()).toHaveLength(1);
    expect(existsSync(fullPath)).toBe(false);

    db.run(sql`DROP TRIGGER fail_screenshot_delete`);
    await removeScreenshot(db, "shot-1", user);
    expect(await db.select().from(screenshots).all()).toHaveLength(0);
  });

  it("allows an admin to delete another member's imported screenshot", async () => {
    const db = createTestDb();
    seedGame(db);
    await seedScreenshot(db);

    await removeScreenshot(db, "shot-1", {
      id: "admin-1",
      name: "Admin",
      isAdmin: true,
      sessionVersion: 0,
    });

    expect(await db.select().from(screenshots).all()).toHaveLength(0);
  });
});
