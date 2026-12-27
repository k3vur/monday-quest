import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { MAX_SCREENSHOTS_PER_GAME } from "../../src/lib/config";
import { games, screenshots } from "../../src/server/db/schema";
import type { DB } from "../../src/server/db/client";
import {
  importRawgScreenshots,
  mediaUsageBytes,
} from "../../src/server/media/service";
import type { ImportRawgScreenshotsOptions } from "../../src/server/media/service";
import { deleteGameFor } from "../../src/server/games/service";
import { removeGameMedia } from "../../src/server/media/images";
import { createTestDb } from "../helpers/db";

let tempDir: string;
let previousDataDir: string | undefined;

beforeEach(async () => {
  previousDataDir = process.env.DATA_DIR;
  tempDir = await mkdtemp(join(tmpdir(), "gb-rawg-import-"));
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

function existingScreenshot(gameId: string, index: number) {
  return {
    id: `shot-${index}`,
    gameId,
    filename: `${String(index).padStart(26, "0")}.webp`,
    caption: "",
    uploadedBy: "user-1",
  };
}

function options(urls: string[], fetchImage?: ImportRawgScreenshotsOptions["fetchImage"]): ImportRawgScreenshotsOptions {
  return {
    getImageUrls: async () => urls,
    fetchImage: fetchImage ?? (async () => png()),
  };
}

describe("importRawgScreenshots", () => {
  it("imports server-provided RAWG images and inserts rows and WebP files", async () => {
    const db = createTestDb();
    seedGame(db);
    const fetchImage = vi.fn(async (_url: string, _maxBytes: number) => png());
    const urls = [
      "https://media.rawg.io/media/cover.jpg",
      "https://media.rawg.io/media/shot.jpg",
    ];

    const result = await importRawgScreenshots(
      db,
      "game-1",
      "user-1",
      3498,
      options(urls, fetchImage),
    );

    expect(result).toEqual({ added: 2 });
    expect(fetchImage).toHaveBeenCalledTimes(2);
    expect(fetchImage.mock.calls[0]?.[0]).toBe(urls[0]);
    expect(fetchImage.mock.calls[0]?.[1]).toBeGreaterThan(0);
    const rows = await db.select().from(screenshots).where(eq(screenshots.gameId, "game-1")).all();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.uploadedBy).toBe("user-1");
      expect(row.filename).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}\.webp$/);
      expect(existsSync(join(tempDir, "media", "game-1", row.filename))).toBe(true);
    }
    expect(await mediaUsageBytes()).toBeGreaterThan(0);
  });

  it("returns zero for an empty image list", async () => {
    const db = createTestDb();
    seedGame(db);
    const fetchImage = vi.fn(async () => png());
    await expect(
      importRawgScreenshots(db, "game-1", "user-1", 3498, options([], fetchImage)),
    ).resolves.toEqual({ added: 0 });
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("skips failed fetches and invalid images while importing good ones", async () => {
    const db = createTestDb();
    seedGame(db);
    const bytes = await png();
    const fetchImage = vi.fn(async (url: string) => {
      if (url.includes("network")) return null;
      if (url.includes("broken")) return Buffer.from("not an image");
      return bytes;
    });
    const urls = [
      "https://media.rawg.io/network.jpg",
      "https://media.rawg.io/broken.jpg",
      "https://media.rawg.io/good.jpg",
    ];

    await expect(
      importRawgScreenshots(db, "game-1", "user-1", 3498, options(urls, fetchImage)),
    ).resolves.toEqual({ added: 1 });
    expect(await db.select().from(screenshots).all()).toHaveLength(1);
  });

  it("throws before fetching when the game does not exist", async () => {
    const db = createTestDb();
    const getImageUrls = vi.fn(async () => ["https://media.rawg.io/a.jpg"]);
    await expect(
      importRawgScreenshots(db, "missing", "user-1", 3498, {
        getImageUrls,
        fetchImage: async () => png(),
      }),
    ).rejects.toThrow(/game not found/i);
    expect(getImageUrls).not.toHaveBeenCalled();
  });

  it("serializes concurrent imports and rechecks the per-game cap", async () => {
    const db = createTestDb();
    seedGame(db);
    const existing = Array.from({ length: MAX_SCREENSHOTS_PER_GAME - 1 }, (_, index) =>
      existingScreenshot("game-1", index),
    );
    db.insert(screenshots).values(existing).run();

    const first = importRawgScreenshots(
      db,
      "game-1",
      "user-1",
      1,
      options(["https://media.rawg.io/first.jpg"]),
    );
    const second = importRawgScreenshots(
      db,
      "game-1",
      "user-1",
      2,
      options(["https://media.rawg.io/second.jpg"]),
    );
    const results = await Promise.all([first, second]);

    expect(results.map((result) => result.added).sort()).toEqual([0, 1]);
    expect(await db.select().from(screenshots).all()).toHaveLength(MAX_SCREENSHOTS_PER_GAME);
  });

  it("rechecks game existence in the insert transaction and cleans up after deletion", async () => {
    const db = createTestDb();
    seedGame(db);
    const fetchImage = vi.fn(async () => {
      db.delete(games).where(eq(games.id, "game-1")).run();
      return png();
    });

    await expect(
      importRawgScreenshots(
        db,
        "game-1",
        "user-1",
        3498,
        options(["https://media.rawg.io/cover.jpg"], fetchImage),
      ),
    ).rejects.toThrow(/game not found/i);
    expect(await db.select().from(screenshots).all()).toHaveLength(0);
    expect(await mediaUsageBytes()).toBe(0);
  });

  it("serializes game deletion behind an in-flight import", async () => {
    const db = createTestDb();
    seedGame(db);
    let markStarted: () => void = () => undefined;
    let releaseFetch: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseFetch = resolve;
    });
    const fetchImage = vi.fn(async () => {
      markStarted();
      await gate;
      return png();
    });
    const importing = importRawgScreenshots(
      db,
      "game-1",
      "user-1",
      3498,
      options(["https://media.rawg.io/cover.jpg"], fetchImage),
    );
    await started;
    const removeMedia = vi.fn(async (gameId: string) => removeGameMedia(gameId));
    const deleting = deleteGameFor(db, "game-1", { removeMedia });
    await Promise.resolve();
    expect(removeMedia).not.toHaveBeenCalled();

    releaseFetch();
    await Promise.all([importing, deleting]);

    expect(removeMedia).toHaveBeenCalledWith("game-1");
    expect(await db.select().from(games).all()).toHaveLength(0);
    expect(await db.select().from(screenshots).all()).toHaveLength(0);
    expect(await mediaUsageBytes()).toBe(0);
  });

  it("cleans up processed files that would exceed the global media quota", async () => {
    const db = createTestDb();
    seedGame(db);
    const result = await importRawgScreenshots(
      db,
      "game-1",
      "user-1",
      3498,
      {
        ...options(["https://media.rawg.io/cover.jpg"]),
        quotaBytes: 1,
      },
    );

    expect(result).toEqual({ added: 0 });
    expect(await db.select().from(screenshots).all()).toHaveLength(0);
    expect(await mediaUsageBytes()).toBe(0);
  });

  it("rejects new imports before fetching when the quota is already exhausted", async () => {
    const db = createTestDb();
    seedGame(db);
    const dir = join(tempDir, "media", "game-1");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "existing.webp"), Buffer.alloc(10));
    const fetchImage = vi.fn(async () => png());

    await expect(
      importRawgScreenshots(db, "game-1", "user-1", 3498, {
        ...options(["https://media.rawg.io/cover.jpg"], fetchImage),
        quotaBytes: 1,
      }),
    ).rejects.toThrow(/quota/);
    expect(fetchImage).not.toHaveBeenCalled();
  });
});
