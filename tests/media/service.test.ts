import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { sql } from "drizzle-orm";
import { games, screenshots } from "../../src/server/db/schema";
import type { DB } from "../../src/server/db/client";
import { processScreenshot } from "../../src/server/media/images";
import {
  hasScreenshotFileRow,
  listGameScreenshots,
  removeScreenshot,
} from "../../src/server/media/service";
import { createTestDb } from "../helpers/db";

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

async function png(): Promise<Buffer> {
  return sharp({
    create: { width: 64, height: 36, channels: 3, background: { r: 90, g: 20, b: 140 } },
  })
    .png()
    .toBuffer();
}

function seedGame(db: DB, id = "game-1"): void {
  db.insert(games).values({ id, title: "Test Game", createdBy: "user-1" }).run();
}

async function seedScreenshot(db: DB, gameId = "game-1", uploadedBy = "user-1") {
  const processed = await processScreenshot(gameId, await png());
  db.insert(screenshots)
    .values({
      id: "shot-1",
      gameId,
      filename: processed.filename,
      caption: "",
      uploadedBy,
    })
    .run();
  return processed;
}

describe("media listing and deletion", () => {
  it("lists imported screenshots with authenticated media URLs", async () => {
    const db = createTestDb();
    seedGame(db);
    const processed = await seedScreenshot(db);

    const listed = await listGameScreenshots(db, "game-1");

    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: "shot-1",
      filename: processed.filename,
      url: `/media/game-1/${processed.filename}`,
      thumbUrl: `/media/game-1/${processed.thumbFilename}`,
      uploadedBy: "user-1",
    });
    expect(Number.isNaN(Date.parse(listed[0]?.createdAt ?? ""))).toBe(false);
  });

  it("allows only the importer or an admin to delete", async () => {
    const db = createTestDb();
    seedGame(db);
    const processed = await seedScreenshot(db);
    const fullPath = join(tempDir, "media", "game-1", processed.filename);
    const thumbPath = join(tempDir, "media", "game-1", processed.thumbFilename);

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
    expect(existsSync(thumbPath)).toBe(false);
  });

  it("requires a matching screenshot row for full files and thumbnails", async () => {
    const db = createTestDb();
    seedGame(db);
    const processed = await seedScreenshot(db);

    expect(await hasScreenshotFileRow(db, "game-1", processed.filename)).toBe(true);
    expect(await hasScreenshotFileRow(db, "game-1", processed.thumbFilename)).toBe(true);
    expect(await hasScreenshotFileRow(db, "game-1", "orphan.webp")).toBe(false);
    expect(await hasScreenshotFileRow(db, "other-game", processed.filename)).toBe(false);
  });

  it("keeps the row when file removal fails so deletion can be retried", async () => {
    const db = createTestDb();
    seedGame(db);
    const processed = await seedScreenshot(db);
    const user = { id: "user-1", name: "Importer", isAdmin: false, sessionVersion: 0 };
    const fullPath = join(tempDir, "media", "game-1", processed.filename);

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
    const processed = await seedScreenshot(db);
    const user = { id: "user-1", name: "Importer", isAdmin: false, sessionVersion: 0 };
    const fullPath = join(tempDir, "media", "game-1", processed.filename);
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
