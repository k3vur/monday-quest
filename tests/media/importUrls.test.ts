import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { MAX_SCREENSHOTS_PER_GAME } from "../../src/lib/config";
import { games, screenshots } from "../../src/server/db/schema";
import type { DB } from "../../src/server/db/client";
import { importGameScreenshotsFromUrls } from "../../src/server/media/service";
import { createTestDb } from "../helpers/db";

let tempDir: string;
let previousDataDir: string | undefined;

beforeEach(async () => {
  previousDataDir = process.env.DATA_DIR;
  tempDir = await mkdtemp(join(tmpdir(), "gb-media-import-"));
  process.env.DATA_DIR = tempDir;
});

afterEach(async () => {
  vi.unstubAllGlobals();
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

function pngResponse(): Promise<Response> {
  return png().then(
    (bytes) => new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png" } }),
  );
}

function stubFetch(routes: Record<string, () => Promise<Response>>): void {
  const fn = vi.fn((input: unknown) => {
    const url = String(input);
    for (const [prefix, handler] of Object.entries(routes)) {
      if (url.startsWith(prefix)) return handler();
    }
    return Promise.reject(new Error(`unexpected url: ${url}`));
  });
  vi.stubGlobal("fetch", fn);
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

describe("importGameScreenshotsFromUrls", () => {
  it("imports images and inserts screenshot rows through the sharp pipeline", async () => {
    const db = createTestDb();
    seedGame(db);
    stubFetch({
      "https://cdn.example.com/a.png": pngResponse,
      "https://cdn.example.com/b.png": pngResponse,
    });

    const result = await importGameScreenshotsFromUrls(db, "game-1", "user-1", [
      "https://cdn.example.com/a.png",
      "https://cdn.example.com/b.png",
    ]);

    expect(result).toEqual({ added: 2 });
    const rows = db.select().from(screenshots).where(eq(screenshots.gameId, "game-1")).all();
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.caption).toBe("");
      expect(row.uploadedBy).toBe("user-1");
      expect(row.filename).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}\.webp$/);
      expect(existsSync(join(tempDir, "media", "game-1", row.filename))).toBe(true);
    }
  });

  it("returns zero for an empty url list without erroring", async () => {
    const db = createTestDb();
    seedGame(db);

    await expect(importGameScreenshotsFromUrls(db, "game-1", "user-1", [])).resolves.toEqual({
      added: 0,
    });
    expect(db.select().from(screenshots).all()).toHaveLength(0);
  });

  it("skips broken urls and still imports the good ones", async () => {
    const db = createTestDb();
    seedGame(db);
    stubFetch({
      "https://cdn.example.com/good.png": pngResponse,
      "https://cdn.example.com/bad-type.png": () =>
        Promise.resolve(new Response("nope", { headers: { "content-type": "text/plain" } })),
      "https://cdn.example.com/bad-network.png": () =>
        Promise.reject(new Error("network down")),
      "https://cdn.example.com/bad-image.png": () =>
        Promise.resolve(
          new Response("not an image", { headers: { "content-type": "image/png" } }),
        ),
      "https://cdn.example.com/good2.png": pngResponse,
    });

    const result = await importGameScreenshotsFromUrls(db, "game-1", "user-1", [
      "https://cdn.example.com/good.png",
      "https://cdn.example.com/bad-type.png",
      "https://cdn.example.com/bad-network.png",
      "https://cdn.example.com/bad-image.png",
      "https://cdn.example.com/good2.png",
    ]);

    expect(result).toEqual({ added: 2 });
    expect(db.select().from(screenshots).all()).toHaveLength(2);
  });

  it("ignores non-https urls", async () => {
    const db = createTestDb();
    seedGame(db);
    stubFetch({});

    const result = await importGameScreenshotsFromUrls(db, "game-1", "user-1", [
      "http://cdn.example.com/a.png",
      "ftp://cdn.example.com/b.png",
    ]);

    expect(result).toEqual({ added: 0 });
    expect(db.select().from(screenshots).all()).toHaveLength(0);
  });

  it("throws when the game does not exist", async () => {
    const db = createTestDb();
    stubFetch({});

    await expect(
      importGameScreenshotsFromUrls(db, "missing", "user-1", ["https://cdn.example.com/a.png"]),
    ).rejects.toThrow(/game not found/i);
  });

  it("stops at the per-game screenshot cap", async () => {
    const db = createTestDb();
    seedGame(db);
    const existing = Array.from({ length: MAX_SCREENSHOTS_PER_GAME - 1 }, (_, index) =>
      existingScreenshot("game-1", index),
    );
    db.insert(screenshots).values(existing).run();
    stubFetch({
      "https://cdn.example.com/1.png": pngResponse,
      "https://cdn.example.com/2.png": pngResponse,
      "https://cdn.example.com/3.png": pngResponse,
    });

    const result = await importGameScreenshotsFromUrls(db, "game-1", "user-1", [
      "https://cdn.example.com/1.png",
      "https://cdn.example.com/2.png",
      "https://cdn.example.com/3.png",
    ]);

    expect(result).toEqual({ added: 1 });
    expect(db.select().from(screenshots).all()).toHaveLength(MAX_SCREENSHOTS_PER_GAME);
  });
});
