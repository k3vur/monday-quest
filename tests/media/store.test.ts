import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  deleteMediaObjects,
  openMedia,
  saveMedia,
} from "../../src/server/media/store";
import { JPEG, PNG, WEBP } from "./fixtures";

let tempDir: string;
let previousDataDir: string | undefined;
let previousDriver: string | undefined;

beforeEach(async () => {
  previousDataDir = process.env.DATA_DIR;
  previousDriver = process.env.DB_DRIVER;
  delete process.env.DB_DRIVER;
  tempDir = await mkdtemp(join(tmpdir(), "gb-media-store-"));
  process.env.DATA_DIR = tempDir;
});

afterEach(async () => {
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
  if (previousDriver === undefined) delete process.env.DB_DRIVER;
  else process.env.DB_DRIVER = previousDriver;
  await rm(tempDir, { recursive: true, force: true });
});

async function readBody(body: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(body).arrayBuffer());
}

describe("media store seam (sqlite driver)", () => {
  it.each([
    ["png", "shot.png", PNG],
    ["jpeg", "shot.jpg", JPEG],
    ["webp", "shot.webp", WEBP],
  ])("roundtrips saved %s bytes and content type through openMedia", async (_label, filename, fixture) => {
    await saveMedia("game-1", filename, fixture.contentType, fixture.bytes);

    expect(existsSync(join(tempDir, "media", "game-1", filename))).toBe(true);
    const opened = await openMedia("game-1", filename);
    expect(opened).not.toBeNull();
    expect(opened?.contentType).toBe(fixture.contentType);
    expect(Array.from(await readBody(opened!.body))).toEqual(Array.from(fixture.bytes));
  });

  it("returns null when the object is missing", async () => {
    expect(await openMedia("game-1", "missing.png")).toBeNull();
    await expect(openMedia("../escape", "shot.png")).rejects.toThrow(/invalid media path/i);
    await expect(
      saveMedia("game-1", "../escape.png", "image/png", PNG.bytes),
    ).rejects.toThrow(/invalid media path/i);
  });

  it("ignores missing objects when deleting and removes saved objects", async () => {
    await saveMedia("game-1", "shot.png", PNG.contentType, PNG.bytes);
    await deleteMediaObjects("game-1", ["shot.png", "already-gone.png"]);
    expect(await openMedia("game-1", "shot.png")).toBeNull();
    await expect(deleteMediaObjects("game-1", ["missing.png"])).resolves.toBeUndefined();
  });
});
