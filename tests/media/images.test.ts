import { describe, expect, it } from "vitest";
import {
  contentTypeForFilename,
  extensionForImageContentType,
  hasImageSignature,
  isAllowedImageContentType,
  normalizeImageContentType,
} from "../../src/server/media/images";
import { JPEG_BYTES, PNG_BYTES, WEBP_BYTES } from "./fixtures";

describe("image content types", () => {
  it("normalizes and allowlists JPEG, PNG and WebP only", () => {
    expect(normalizeImageContentType(" Image/PNG; charset=binary ")).toBe("image/png");
    expect(isAllowedImageContentType("image/jpeg")).toBe(true);
    expect(isAllowedImageContentType("image/png")).toBe(true);
    expect(isAllowedImageContentType("image/webp")).toBe(true);
    expect(isAllowedImageContentType("image/gif")).toBe(false);
    expect(isAllowedImageContentType("text/plain")).toBe(false);

    expect(extensionForImageContentType("image/jpeg")).toBe("jpg");
    expect(extensionForImageContentType("image/png; charset=binary")).toBe("png");
    expect(extensionForImageContentType("image/webp")).toBe("webp");
    expect(extensionForImageContentType("image/svg+xml")).toBeNull();
  });

  it("maps stored filenames back to content types", () => {
    expect(contentTypeForFilename("abc.jpg")).toBe("image/jpeg");
    expect(contentTypeForFilename("abc.png")).toBe("image/png");
    expect(contentTypeForFilename("abc.webp")).toBe("image/webp");
    expect(contentTypeForFilename("abc.bin")).toBe("application/octet-stream");
  });
});

describe("image signatures", () => {
  it("accepts the embedded PNG, JPEG and WebP fixtures", () => {
    expect(hasImageSignature(PNG_BYTES, "image/png")).toBe(true);
    expect(hasImageSignature(JPEG_BYTES, "image/jpeg")).toBe(true);
    expect(hasImageSignature(WEBP_BYTES, "image/webp")).toBe(true);
  });

  it("rejects invalid, empty, short and mislabeled bytes", () => {
    expect(hasImageSignature(new Uint8Array(0), "image/png")).toBe(false);
    expect(
      hasImageSignature(new TextEncoder().encode("definitely not an image"), "image/png"),
    ).toBe(false);
    expect(hasImageSignature(PNG_BYTES, "image/jpeg")).toBe(false);
    expect(hasImageSignature(JPEG_BYTES, "text/plain")).toBe(false);
    expect(hasImageSignature(new Uint8Array([0x52, 0x49, 0x46, 0x46]), "image/webp")).toBe(false);
  });
});
