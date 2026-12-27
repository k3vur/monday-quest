import { describe, expect, it } from "vitest";
import {
  isMediaFilename,
  resolveMediaFile,
  thumbnailFilename,
} from "../../src/server/media/images";

const ROOT = "/srv/data/media";

describe("resolveMediaFile", () => {
  it("resolves a normal media file under the media root", () => {
    expect(resolveMediaFile("game-1", "01ABC.webp", ROOT)).toBe("/srv/data/media/game-1/01ABC.webp");
    expect(resolveMediaFile("game-1", "01ABC_t.webp", ROOT)).toBe(
      "/srv/data/media/game-1/01ABC_t.webp",
    );
  });

  it.each([
    ["..", "01ABC.webp"],
    [".", "01ABC.webp"],
    ["game-1", ".."],
    ["game-1", "."],
    ["game-1", "../secret.webp"],
    ["game-1", "../../etc/passwd"],
    ["game-1", "sub/01ABC.webp"],
    ["game-1", "sub\\01ABC.webp"],
    ["game-1", "/etc/passwd"],
    ["./game-1", "01ABC.webp"],
    ["..%2fgame", "01ABC.webp"],
    ["game-1", "%2e%2e%2fsecret.webp"],
    ["game-1", "..%2fsecret.webp"],
    ["game-1", "%2e%2e"],
    ["game-1", "01ABC.webp%00.png"],
    ["game-1", "01ABC.webp\0.png"],
    ["", "01ABC.webp"],
    ["game-1", ""],
  ])("rejects traversal attempt gameId=%j filename=%j", (gameId, filename) => {
    expect(() => resolveMediaFile(gameId, filename, ROOT)).toThrow(/invalid media path/i);
  });

  it("rejects absolute paths that look like they stay under the root", () => {
    expect(() => resolveMediaFile("/srv/data/media/game-1", "01ABC.webp", ROOT)).toThrow(
      /invalid media path/i,
    );
    expect(() => resolveMediaFile("game-1", "/srv/data/media/game-1/01ABC.webp", ROOT)).toThrow(
      /invalid media path/i,
    );
  });

  it("resolves nested media root cleanly without needing a trailing slash", () => {
    expect(resolveMediaFile("game-1", "x.webp", "/srv/data/media/")).toBe(
      "/srv/data/media/game-1/x.webp",
    );
  });
});

describe("media filename helpers", () => {
  it("derives the thumbnail filename", () => {
    expect(thumbnailFilename("01ABC.webp")).toBe("01ABC_t.webp");
  });

  it("only accepts webp media filenames for serving", () => {
    expect(isMediaFilename("01ABC.webp")).toBe(true);
    expect(isMediaFilename("01ABC_t.webp")).toBe(true);
    expect(isMediaFilename("../01ABC.webp")).toBe(false);
    expect(isMediaFilename("01ABC.png")).toBe(false);
    expect(isMediaFilename("01ABC.webp%00")).toBe(false);
  });
});
