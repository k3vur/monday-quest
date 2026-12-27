import { dataDir } from "../../lib/config.ts";

const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
  "youtu.be",
]);

export const ALLOWED_IMAGE_CONTENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedImageContentType = (typeof ALLOWED_IMAGE_CONTENT_TYPES)[number];

const EXTENSION_BY_CONTENT_TYPE: Record<AllowedImageContentType, "jpg" | "png" | "webp"> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const CONTENT_TYPE_BY_EXTENSION: Record<string, AllowedImageContentType> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

// Stored media filenames are `<ulid>.<jpg|png|webp>`. Older databases stored
// `<ulid>.webp`, and UI call sites (notably voting's mediaThumbUrl) may still
// request a legacy `_t.webp` thumbnail alias; the media route maps that alias
// back to the full-image row and serves the original bytes.
const MEDIA_FILENAME_PATTERN = /^[A-Za-z0-9_-]+\.(?:jpg|png|webp)$/;
const MEDIA_THUMB_ALIAS_PATTERN =
  /^[A-Za-z0-9_-]+(?:_t\.webp|\.(?:jpg|png)_t\.webp)$/;

export function parseYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (YOUTUBE_ID_PATTERN.test(trimmed)) return trimmed;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;

  const segments = url.pathname.split("/").filter((segment) => segment.length > 0);

  if (host === "youtu.be") {
    if (segments.length !== 1) return null;
    const id = segments[0];
    return id !== undefined && YOUTUBE_ID_PATTERN.test(id) ? id : null;
  }

  if (segments.length === 1 && segments[0] === "watch") {
    const id = url.searchParams.get("v");
    return id !== null && YOUTUBE_ID_PATTERN.test(id) ? id : null;
  }

  if (segments.length === 2 && (segments[0] === "shorts" || segments[0] === "embed")) {
    const id = segments[1];
    return id !== undefined && YOUTUBE_ID_PATTERN.test(id) ? id : null;
  }

  return null;
}

export function normalizeImageContentType(value: string | null | undefined): string {
  if (!value) return "";
  const [type] = value.split(";");
  return (type ?? "").trim().toLowerCase();
}

export function extensionForImageContentType(
  contentType: string,
): "jpg" | "png" | "webp" | null {
  const normalized = normalizeImageContentType(contentType);
  if (!isAllowedImageContentType(normalized)) return null;
  return EXTENSION_BY_CONTENT_TYPE[normalized];
}

export function isAllowedImageContentType(
  contentType: string,
): contentType is AllowedImageContentType {
  return (ALLOWED_IMAGE_CONTENT_TYPES as readonly string[]).includes(
    normalizeImageContentType(contentType),
  );
}

export function contentTypeForFilename(filename: string): string {
  const lower = filename.toLowerCase();
  const dot = lower.lastIndexOf(".");
  if (dot < 0) return "application/octet-stream";
  return CONTENT_TYPE_BY_EXTENSION[lower.slice(dot + 1)] ?? "application/octet-stream";
}

export function hasImageSignature(bytes: Uint8Array, contentType: string): boolean {
  const type = normalizeImageContentType(contentType);
  if (type === "image/png") {
    const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.byteLength < signature.length) return false;
    return signature.every((value, index) => bytes[index] === value);
  }
  if (type === "image/jpeg") {
    return bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (type === "image/webp") {
    if (bytes.byteLength < 12) return false;
    const riff = [0x52, 0x49, 0x46, 0x46];
    const webp = [0x57, 0x45, 0x42, 0x50];
    return (
      riff.every((value, index) => bytes[index] === value) &&
      webp.every((value, index) => bytes[8 + index] === value)
    );
  }
  return false;
}

export function isSafeSegment(segment: string): boolean {
  if (segment.length === 0 || segment === "." || segment === "..") return false;
  if (
    segment.includes("/") ||
    segment.includes("\\") ||
    segment.includes("\0") ||
    segment.includes("%")
  ) {
    return false;
  }
  if (/^[A-Za-z]:/.test(segment)) return false;
  return true;
}

export function mediaRoot(): string {
  const dir = dataDir();
  const trimmed = dir.length > 1 ? dir.replace(/[\\/]+$/, "") : dir;
  return `${trimmed}/media`;
}

export function gameMediaDir(gameId: string, root: string = mediaRoot()): string {
  if (!isSafeSegment(gameId)) {
    throw new Error("Invalid media path.");
  }
  const rootPath = root.length > 1 ? root.replace(/[\\/]+$/, "") : root;
  return `${rootPath}/${gameId}`;
}

export function resolveMediaFile(
  gameId: string,
  filename: string,
  root: string = mediaRoot(),
): string {
  if (!isSafeSegment(gameId) || !isSafeSegment(filename)) {
    throw new Error("Invalid media path.");
  }
  const dir = gameMediaDir(gameId, root);
  const candidate = `${dir}/${filename}`;
  const prefix = dir.endsWith("/") ? dir : `${dir}/`;
  if (!candidate.startsWith(prefix)) {
    throw new Error("Invalid media path.");
  }
  return candidate;
}

export function isMediaFilename(filename: string): boolean {
  return (
    MEDIA_FILENAME_PATTERN.test(filename) ||
    MEDIA_THUMB_ALIAS_PATTERN.test(filename)
  );
}
