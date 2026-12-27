import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { games, screenshots } from "../../src/server/db/schema";
import { createGameFor } from "../../src/server/games/service";
import { createTestDb } from "../helpers/db";

let tempDir: string;
let previousDataDir: string | undefined;

beforeEach(async () => {
  previousDataDir = process.env.DATA_DIR;
  tempDir = await mkdtemp(join(tmpdir(), "gb-create-rawg-"));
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

describe("createGameFor with RAWG data", () => {
  it("stores rawgId and imports screenshot urls", async () => {
    const db = createTestDb();
    const bytes = await png();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(new Uint8Array(bytes), { headers: { "content-type": "image/png" } }),
      ),
    );

    const { id } = await createGameFor(db, "u1", {
      title: "Hades",
      platform: "PC",
      minPlayers: null,
      maxPlayers: null,
      pitch: "",
      trailerYoutubeId: null,
      rawgId: 3498,
      screenshotUrls: ["https://cdn.example.com/shot.png"],
    });

    const row = db.select().from(games).where(eq(games.id, id)).get();
    expect(row?.rawgId).toBe(3498);

    const shots = db.select().from(screenshots).where(eq(screenshots.gameId, id)).all();
    expect(shots).toHaveLength(1);
    expect(shots[0]?.uploadedBy).toBe("u1");
  });

  it("defaults rawgId to null when omitted", async () => {
    const db = createTestDb();

    const { id } = await createGameFor(db, "u1", {
      title: "Celeste",
      platform: "",
      minPlayers: null,
      maxPlayers: null,
      pitch: "",
      trailerYoutubeId: null,
    });

    const row = db.select().from(games).where(eq(games.id, id)).get();
    expect(row?.rawgId).toBeNull();
    expect(db.select().from(screenshots).where(eq(screenshots.gameId, id)).all()).toHaveLength(0);
  });

  it("still creates the game when the import fails", async () => {
    const db = createTestDb();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));

    const { id } = await createGameFor(db, "u1", {
      title: "Hollow Knight",
      platform: "Switch",
      minPlayers: null,
      maxPlayers: null,
      pitch: "A pitch",
      trailerYoutubeId: null,
      rawgId: 361,
      screenshotUrls: ["https://cdn.example.com/shot.png"],
    });

    const row = db.select().from(games).where(eq(games.id, id)).get();
    expect(row).toMatchObject({
      id,
      title: "Hollow Knight",
      rawgId: 361,
    });
    expect(db.select().from(screenshots).where(eq(screenshots.gameId, id)).all()).toHaveLength(0);
  });
});
