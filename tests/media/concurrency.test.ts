import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import {
  MAX_MEDIA_BYTES_TOTAL,
  MAX_SCREENSHOTS_PER_GAME,
} from "../../src/lib/config";
import type { DB } from "../../src/server/db/client";
import { appCounters, games, screenshots } from "../../src/server/db/schema";
import {
  importRawgScreenshots,
  mediaUsageBytes,
} from "../../src/server/media/service";
import { deleteGameFor } from "../../src/server/games/service";
import { createTestDb } from "../helpers/db";
import { PNG } from "./fixtures";

let tempDir: string;
let previousDataDir: string | undefined;

beforeEach(async () => {
  previousDataDir = process.env.DATA_DIR;
  tempDir = await mkdtemp(join(tmpdir(), "gb-media-concurrency-"));
  process.env.DATA_DIR = tempDir;
});

afterEach(async () => {
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
  await rm(tempDir, { recursive: true, force: true });
});

function seedGame(db: DB, id = "game-1"): void {
  db.insert(games).values({ id, title: "Test Game", createdBy: "u1" }).run();
}

function importOne(db: DB, rawgId: number) {
  return importRawgScreenshots(db, "game-1", "u1", rawgId, {
    getImageUrls: async () => [`https://media.rawg.io/${rawgId}.jpg`],
    fetchImage: async () => PNG,
  });
}

describe("media concurrency guards", () => {
  it("two imports racing at the per-game cap leave exactly 30 rows", async () => {
    const db = createTestDb();
    seedGame(db);
    db.insert(screenshots)
      .values(
        Array.from({ length: MAX_SCREENSHOTS_PER_GAME - 1 }, (_, index) => ({
          id: `shot-${index}`,
          gameId: "game-1",
          filename: `${String(index).padStart(26, "0")}.webp`,
          caption: "",
          uploadedBy: "u1",
        })),
      )
      .run();

    const results = await Promise.all([importOne(db, 1), importOne(db, 2)]);

    expect(results.map((result) => result.added).sort()).toEqual([0, 1]);
    expect(await db.select().from(screenshots).all()).toHaveLength(MAX_SCREENSHOTS_PER_GAME);
    expect(await mediaUsageBytes(db)).toBe(PNG.bytes.byteLength);
    const files = await readdir(join(tempDir, "media", "game-1"));
    expect(files).toHaveLength(1);
  });

  it("refuses reservations that would take media bytes past MAX_MEDIA_BYTES_TOTAL", async () => {
    const db = createTestDb();
    seedGame(db);
    const starting = MAX_MEDIA_BYTES_TOTAL - 10;
    db.insert(appCounters).values({ name: "media_bytes", value: starting }).run();

    const result = await importOne(db, 1);

    expect(result).toEqual({ added: 0 });
    expect(await db.select().from(screenshots).all()).toHaveLength(0);
    expect(await mediaUsageBytes(db)).toBe(starting);
    expect(existsSync(join(tempDir, "media", "game-1"))).toBe(false);
  });

  it("does not exceed the quota when two imports race for the last bytes", async () => {
    const db = createTestDb();
    seedGame(db);
    const starting = MAX_MEDIA_BYTES_TOTAL - PNG.bytes.byteLength;
    db.insert(appCounters).values({ name: "media_bytes", value: starting }).run();

    const results = await Promise.all([importOne(db, 1), importOne(db, 2)]);

    expect(results.map((result) => result.added).sort()).toEqual([0, 1]);
    expect(await mediaUsageBytes(db)).toBeLessThanOrEqual(MAX_MEDIA_BYTES_TOTAL);
    expect(await db.select().from(screenshots).all()).toHaveLength(1);
    const files = await readdir(join(tempDir, "media", "game-1"));
    expect(files).toHaveLength(1);
  });

  it("leaves no orphan rows when deletion races an in-flight import", async () => {
    const db = createTestDb();
    seedGame(db);
    let releaseFetch: () => void = () => undefined;
    let markStarted: () => void = () => undefined;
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
    const importing = importRawgScreenshots(db, "game-1", "u1", 3498, {
      getImageUrls: async () => ["https://media.rawg.io/cover.jpg"],
      fetchImage,
    });
    await started;
    await deleteGameFor(db, "game-1");
    releaseFetch();
    const results = await Promise.allSettled([importing]);

    expect(results[0]?.status).toBe("rejected");
    expect(await db.select().from(games).where(eq(games.id, "game-1")).get()).toBeUndefined();
    expect(await db.select().from(screenshots).all()).toHaveLength(0);
    expect(await mediaUsageBytes(db)).toBe(0);
    expect(existsSync(join(tempDir, "media", "game-1"))).toBe(false);
  });
});
