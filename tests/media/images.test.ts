import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { MAX_IMPORT_BYTES } from "../../src/lib/config";
import {
  processScreenshot,
  resolveMediaFile,
  thumbnailFilename,
} from "../../src/server/media/images";

let tempDir: string;
let previousDataDir: string | undefined;

beforeEach(async () => {
  previousDataDir = process.env.DATA_DIR;
  tempDir = await mkdtemp(join(tmpdir(), "gb-media-images-"));
  process.env.DATA_DIR = tempDir;
});

afterEach(async () => {
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
  await rm(tempDir, { recursive: true, force: true });
});

async function makePng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 40, g: 20, b: 90 },
    },
  })
    .png()
    .toBuffer();
}

describe("processScreenshot", () => {
  it("writes a resized webp and a thumbnail under data/media/<gameId>", async () => {
    const input = await makePng(2000, 1200);
    const result = await processScreenshot("game-1", input);

    expect(result.filename).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}\.webp$/);
    expect(result.thumbFilename).toBe(thumbnailFilename(result.filename));
    expect(result.thumbFilename).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}_t\.webp$/);

    const fullPath = join(tempDir, "media", "game-1", result.filename);
    const thumbPath = join(tempDir, "media", "game-1", result.thumbFilename);
    expect(existsSync(fullPath)).toBe(true);
    expect(existsSync(thumbPath)).toBe(true);

    const fullMeta = await sharp(fullPath).metadata();
    expect(fullMeta.format).toBe("webp");
    expect(fullMeta.width).toBe(1600);
    expect(fullMeta.height).toBe(960);

    const thumbMeta = await sharp(thumbPath).metadata();
    expect(thumbMeta.format).toBe("webp");
    expect(thumbMeta.width).toBe(480);
    expect(thumbMeta.height).toBe(288);

    const entries = await readdir(join(tempDir, "media", "game-1"));
    expect(entries.sort()).toEqual([result.filename, result.thumbFilename].sort());
    expect(result.byteSize).toBe((await stat(fullPath)).size + (await stat(thumbPath)).size);
  });

  it("does not upscale small images", async () => {
    const input = await makePng(200, 100);
    const result = await processScreenshot("game-1", input);
    const fullPath = join(tempDir, "media", "game-1", result.filename);
    const fullMeta = await sharp(fullPath).metadata();
    expect(fullMeta.width).toBe(200);
    expect(fullMeta.height).toBe(100);
  });

  it("applies EXIF orientation before resizing", async () => {
    const rotatedJpeg = await sharp({
      create: {
        width: 1000,
        height: 500,
        channels: 3,
        background: { r: 10, g: 80, b: 40 },
      },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();

    const result = await processScreenshot("game-1", rotatedJpeg);
    const fullPath = join(tempDir, "media", "game-1", result.filename);
    const meta = await sharp(fullPath).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(500);
    expect(meta.height).toBe(1000);
  });

  it("accepts a large source image and keeps both outputs within limits", async () => {
    const input = await makePng(4000, 3000);
    const result = await processScreenshot("game-1", input);
    const fullMeta = await sharp(join(tempDir, "media", "game-1", result.filename)).metadata();
    const thumbMeta = await sharp(join(tempDir, "media", "game-1", result.thumbFilename)).metadata();
    expect(fullMeta.width).toBeLessThanOrEqual(1600);
    expect(fullMeta.height).toBeLessThanOrEqual(1600);
    expect(thumbMeta.width).toBeLessThanOrEqual(480);
    expect(thumbMeta.height).toBeLessThanOrEqual(480);
  });

  it("rejects empty, oversized and non-image buffers without leaving files behind", async () => {
    await expect(processScreenshot("game-1", Buffer.alloc(0))).rejects.toThrow(/empty/i);
    await expect(
      processScreenshot("game-1", Buffer.alloc(MAX_IMPORT_BYTES + 1)),
    ).rejects.toThrow(/15 MB/);
    await expect(
      processScreenshot("game-1", Buffer.from("definitely not an image")),
    ).rejects.toThrow(/could not read|image/i);

    const mediaDir = join(tempDir, "media", "game-1");
    if (existsSync(mediaDir)) {
      expect(await readdir(mediaDir)).toEqual([]);
    }
  });

  it("refuses traversal-shaped game ids", async () => {
    const input = await makePng(32, 32);
    await expect(processScreenshot("../escape", input)).rejects.toThrow(/invalid media path/i);
    await expect(() => resolveMediaFile("game-1", "abc.webp", tempDir)).not.toThrow();
  });
});
