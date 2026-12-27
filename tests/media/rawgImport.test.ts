import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { MAX_SCREENSHOTS_PER_GAME } from "../../src/lib/config";
import { appCounters, games, screenshots } from "../../src/server/db/schema";
import type { DB } from "../../src/server/db/client";
import {
  importRawgScreenshots,
  mediaUsageBytes,
} from "../../src/server/media/service";
import type { ImportRawgScreenshotsOptions } from "../../src/server/media/service";
import { deleteGameFor } from "../../src/server/games/service";
import { openMedia } from "../../src/server/media/store";
import { createTestDb } from "../helpers/db";
import { JPEG, PNG } from "./fixtures";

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

function options(
  urls: string[],
  fetchImage?: ImportRawgScreenshotsOptions["fetchImage"],
): ImportRawgScreenshotsOptions {
  return {
    getImageUrls: async () => urls,
    fetchImage: fetchImage ?? (async () => PNG),
  };
}

describe("importRawgScreenshots", () => {
  it("imports server-provided RAWG images and stores original bytes plus rows", async () => {
    const db = createTestDb();
    seedGame(db);
    const fetchImage = vi.fn(async (_url: string, _maxBytes: number) => PNG);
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
      expect(row.filename).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}\.png$/);
      expect(row.contentType).toBe("image/png");
      expect(row.bytes).toBe(PNG.bytes.byteLength);
      expect(existsSync(join(tempDir, "media", "game-1", row.filename))).toBe(true);
      const opened = await openMedia("game-1", row.filename);
      expect(opened).not.toBeNull();
      const roundtrip = new Uint8Array(await new Response(opened!.body).arrayBuffer());
      expect(Array.from(roundtrip)).toEqual(Array.from(PNG.bytes));
    }
    expect(await mediaUsageBytes(db)).toBe(2 * PNG.bytes.byteLength);
  });

  it("derives the stored extension from the fetched content type", async () => {
    const db = createTestDb();
    seedGame(db);

    const result = await importRawgScreenshots(
      db,
      "game-1",
      "user-1",
      3498,
      options(["https://media.rawg.io/media/shot.jpg"], async () => JPEG),
    );

    expect(result).toEqual({ added: 1 });
    const row = await db.select().from(screenshots).get();
    expect(row?.filename).toMatch(/\.jpg$/);
    expect(row?.contentType).toBe("image/jpeg");
  });

  it("returns zero for an empty image list", async () => {
    const db = createTestDb();
    seedGame(db);
    const fetchImage = vi.fn(async () => PNG);
    await expect(
      importRawgScreenshots(db, "game-1", "user-1", 3498, options([], fetchImage)),
    ).resolves.toEqual({ added: 0 });
    expect(fetchImage).not.toHaveBeenCalled();
  });

  it("skips failed fetches, disallowed content types and invalid images while importing good ones", async () => {
    const db = createTestDb();
    seedGame(db);
    const fetchImage = vi.fn(async (url: string) => {
      if (url.includes("network")) return null;
      if (url.includes("broken")) return new TextEncoder().encode("not an image");
      if (url.includes("gif")) return { bytes: PNG.bytes, contentType: "image/gif" };
      return PNG;
    });
    const urls = [
      "https://media.rawg.io/network.jpg",
      "https://media.rawg.io/broken.jpg",
      "https://media.rawg.io/gif.jpg",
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
        fetchImage: async () => PNG,
      }),
    ).rejects.toThrow(/game not found/i);
    expect(getImageUrls).not.toHaveBeenCalled();
  });

  it("guards concurrent imports at the per-game cap so exactly 30 rows remain", async () => {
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
    expect(await mediaUsageBytes(db)).toBe(PNG.bytes.byteLength);
  });

  it("rechecks game existence in the insert guard and cleans up after deletion", async () => {
    const db = createTestDb();
    seedGame(db);
    const fetchImage = vi.fn(async () => {
      db.delete(games).where(eq(games.id, "game-1")).run();
      return PNG;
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
    expect(await mediaUsageBytes(db)).toBe(0);
    expect(existsSync(join(tempDir, "media", "game-1"))).toBe(false);
  });

  it("leaves no orphan rows when a game is deleted while its import is in flight", async () => {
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
      return PNG;
    });
    const importing = importRawgScreenshots(
      db,
      "game-1",
      "user-1",
      3498,
      options(["https://media.rawg.io/cover.jpg"], fetchImage),
    );
    await started;
    await deleteGameFor(db, "game-1");

    releaseFetch();
    await expect(importing).rejects.toThrow(/game not found/i);

    expect(await db.select().from(games).all()).toHaveLength(0);
    expect(await db.select().from(screenshots).all()).toHaveLength(0);
    expect(await mediaUsageBytes(db)).toBe(0);
    expect(existsSync(join(tempDir, "media", "game-1"))).toBe(false);
  });

  it("skips images that would exceed the global media quota", async () => {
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
    expect(await mediaUsageBytes(db)).toBe(0);
    expect(existsSync(join(tempDir, "media", "game-1"))).toBe(false);
  });

  it("rejects new imports before fetching when the quota is already exhausted", async () => {
    const db = createTestDb();
    seedGame(db);
    db.insert(appCounters).values({ name: "media_bytes", value: 10 }).run();
    const fetchImage = vi.fn(async () => PNG);

    await expect(
      importRawgScreenshots(db, "game-1", "user-1", 3498, {
        ...options(["https://media.rawg.io/cover.jpg"], fetchImage),
        quotaBytes: 1,
      }),
    ).rejects.toThrow(/quota/);
    expect(fetchImage).not.toHaveBeenCalled();
  });
});
