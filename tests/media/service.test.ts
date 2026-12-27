import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { MAX_SCREENSHOTS_PER_GAME, MAX_UPLOAD_BYTES } from "../../src/lib/config";
import { games, screenshots } from "../../src/server/db/schema";
import type { DB } from "../../src/server/db/client";
import { createTestDb } from "../helpers/db";
import {
  addGameScreenshots,
  listGameScreenshots,
  removeScreenshot,
} from "../../src/server/media/service";
import type { UploadFileInput } from "../../src/server/media/service";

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

async function imageFile(name = "shot.png"): Promise<UploadFileInput> {
  return { name, type: "image/png", bytes: await png() };
}

function seedGame(db: DB, id = "game-1"): void {
  db.insert(games).values({ id, title: "Test Game", createdBy: "user-1" }).run();
}

function existingScreenshot(gameId: string, index: number): {
  id: string;
  gameId: string;
  filename: string;
  caption: string;
  uploadedBy: string;
} {
  return {
    id: `shot-${index}`,
    gameId,
    filename: `${String(index).padStart(26, "0")}.webp`,
    caption: "",
    uploadedBy: "user-1",
  };
}

describe("media service", () => {
  it("uploads screenshots, stores rows and both files, and lists public URLs", async () => {
    const db = createTestDb();
    seedGame(db);

    const result = await addGameScreenshots(db, {
      gameId: "game-1",
      uploadedBy: "user-1",
      files: [await imageFile(), await imageFile("second.png")],
    });
    expect(result).toEqual({ added: 2 });

    const rows = db.select().from(screenshots).where(eq(screenshots.gameId, "game-1")).all();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.filename).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}\.webp$/);
      expect(row.uploadedBy).toBe("user-1");
      expect(existsSync(join(tempDir, "media", "game-1", row.filename))).toBe(true);
      const thumb = row.filename.replace(/\.webp$/, "_t.webp");
      expect(existsSync(join(tempDir, "media", "game-1", thumb))).toBe(true);
    }

    const listed = listGameScreenshots(db, "game-1");
    expect(listed).toHaveLength(2);
    const first = listed[0]!;
    expect(first.url).toBe(`/media/game-1/${first.filename}`);
    expect(first.thumbUrl).toBe(
      `/media/game-1/${first.filename.replace(/\.webp$/, "_t.webp")}`,
    );
    expect(first.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("lets the uploader or an admin delete a screenshot and removes both files", async () => {
    const db = createTestDb();
    seedGame(db);
    await addGameScreenshots(db, {
      gameId: "game-1",
      uploadedBy: "user-1",
      files: [await imageFile()],
    });
    const row = db.select().from(screenshots).get()!;
    const fullPath = join(tempDir, "media", "game-1", row.filename);
    const thumbPath = join(tempDir, "media", "game-1", row.filename.replace(/\.webp$/, "_t.webp"));

    await expect(
      removeScreenshot(db, row.id, { id: "user-2", name: "Other", isAdmin: false }),
    ).rejects.toThrow(/uploaded a screenshot or an admin/i);
    expect(db.select().from(screenshots).get()).toBeDefined();

    await removeScreenshot(db, row.id, { id: "user-1", name: "Uploader", isAdmin: false });
    expect(db.select().from(screenshots).all()).toHaveLength(0);
    expect(existsSync(fullPath)).toBe(false);
    expect(existsSync(thumbPath)).toBe(false);

    await addGameScreenshots(db, {
      gameId: "game-1",
      uploadedBy: "user-1",
      files: [await imageFile()],
    });
    const second = db.select().from(screenshots).get()!;
    await removeScreenshot(db, second.id, { id: "admin-1", name: "Admin", isAdmin: true });
    expect(db.select().from(screenshots).all()).toHaveLength(0);
  });

  it("enforces the per-game screenshot cap", async () => {
    const db = createTestDb();
    seedGame(db);

    const existing = Array.from({ length: MAX_SCREENSHOTS_PER_GAME - 1 }, (_, index) =>
      existingScreenshot("game-1", index),
    );
    db.insert(screenshots).values(existing).run();

    await expect(
      addGameScreenshots(db, {
        gameId: "game-1",
        uploadedBy: "user-1",
        files: [await imageFile(), await imageFile()],
      }),
    ).rejects.toThrow(/at most 30 screenshots/i);
    expect(db.select().from(screenshots).all()).toHaveLength(MAX_SCREENSHOTS_PER_GAME - 1);

    db.delete(screenshots).run();
    const almostFull = Array.from({ length: MAX_SCREENSHOTS_PER_GAME - 2 }, (_, index) =>
      existingScreenshot("game-1", index),
    );
    db.insert(screenshots).values(almostFull).run();

    await expect(
      addGameScreenshots(db, {
        gameId: "game-1",
        uploadedBy: "user-1",
        files: [await imageFile(), await imageFile()],
      }),
    ).resolves.toEqual({ added: 2 });

    await expect(
      addGameScreenshots(db, {
        gameId: "game-1",
        uploadedBy: "user-1",
        files: [await imageFile()],
      }),
    ).rejects.toThrow(/at most 30 screenshots/i);
  });

  it("validates game existence, file count, types, sizes and empty files", async () => {
    const db = createTestDb();

    await expect(
      addGameScreenshots(db, {
        gameId: "missing",
        uploadedBy: "user-1",
        files: [await imageFile()],
      }),
    ).rejects.toThrow(/game not found/i);

    seedGame(db);

    await expect(
      addGameScreenshots(db, { gameId: "game-1", uploadedBy: "user-1", files: [] }),
    ).rejects.toThrow(/at least one screenshot/i);

    const eleven = await Promise.all(
      Array.from({ length: 11 }, (_, index) => imageFile(`shot-${index}.png`)),
    );
    await expect(
      addGameScreenshots(db, { gameId: "game-1", uploadedBy: "user-1", files: eleven }),
    ).rejects.toThrow(/up to 10 screenshots/i);

    await expect(
      addGameScreenshots(db, {
        gameId: "game-1",
        uploadedBy: "user-1",
        files: [{ name: "notes.txt", type: "text/plain", bytes: Buffer.from("hi") }],
      }),
    ).rejects.toThrow(/only image files/i);

    await expect(
      addGameScreenshots(db, {
        gameId: "game-1",
        uploadedBy: "user-1",
        files: [{ name: "empty.png", type: "image/png", bytes: Buffer.alloc(0) }],
      }),
    ).rejects.toThrow(/empty/i);

    await expect(
      addGameScreenshots(db, {
        gameId: "game-1",
        uploadedBy: "user-1",
        files: [
          { name: "huge.png", type: "image/png", bytes: Buffer.alloc(MAX_UPLOAD_BYTES + 1) },
        ],
      }),
    ).rejects.toThrow(/15 MB/);

    expect(db.select().from(screenshots).all()).toHaveLength(0);
  });

  it("rolls back rows and files when one image in a batch cannot be decoded", async () => {
    const db = createTestDb();
    seedGame(db);

    await expect(
      addGameScreenshots(db, {
        gameId: "game-1",
        uploadedBy: "user-1",
        files: [
          await imageFile(),
          { name: "broken.png", type: "image/png", bytes: Buffer.from("not an image") },
        ],
      }),
    ).rejects.toThrow(/could not read|image/i);

    expect(db.select().from(screenshots).all()).toHaveLength(0);
    const dir = join(tempDir, "media", "game-1");
    if (existsSync(dir)) {
      expect(await readdir(dir)).toEqual([]);
    }
  });
});
