import { mkdir, rm, stat, unlink } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import sharp from "sharp";
import { ulid } from "ulid";
import { MAX_IMPORT_BYTES, dataDir } from "../../lib/config.ts";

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

const SCREENSHOT_MAX_DIMENSION = 1600;
const THUMBNAIL_MAX_DIMENSION = 480;
const SCREENSHOT_QUALITY = 80;
const THUMBNAIL_QUALITY = 70;

const MEDIA_FILENAME_PATTERN = /^[A-Za-z0-9_-]+(_t)?\.webp$/;

export interface ProcessedScreenshot {
  filename: string;
  thumbFilename: string;
  byteSize: number;
}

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

function isSafeSegment(segment: string): boolean {
  if (segment.length === 0 || segment === "." || segment === "..") return false;
  if (
    segment.includes("/") ||
    segment.includes("\\") ||
    segment.includes("\0") ||
    segment.includes("%")
  ) {
    return false;
  }
  return !isAbsolute(segment) && resolve(segment) !== segment;
}

export function mediaRoot(): string {
  return resolve(dataDir(), "media");
}

export function resolveMediaFile(
  gameId: string,
  filename: string,
  root: string = mediaRoot(),
): string {
  if (!isSafeSegment(gameId) || !isSafeSegment(filename)) {
    throw new Error("Invalid media path.");
  }
  const rootPath = resolve(root);
  const candidate = resolve(rootPath, gameId, filename);
  const prefix = rootPath.endsWith(sep) ? rootPath : `${rootPath}${sep}`;
  if (!candidate.startsWith(prefix)) {
    throw new Error("Invalid media path.");
  }
  return candidate;
}

export function isMediaFilename(filename: string): boolean {
  return MEDIA_FILENAME_PATTERN.test(filename);
}

export function thumbnailFilename(filename: string): string {
  if (filename.endsWith(".webp")) {
    return `${filename.slice(0, -".webp".length)}_t.webp`;
  }
  return `${filename}_t.webp`;
}

export function gameMediaDir(gameId: string, root: string = mediaRoot()): string {
  if (!isSafeSegment(gameId)) {
    throw new Error("Invalid media path.");
  }
  return join(resolve(root), gameId);
}

export async function processScreenshot(
  gameId: string,
  file: Buffer,
): Promise<ProcessedScreenshot> {
  if (file.byteLength === 0) throw new Error("The imported image is empty.");
  if (file.byteLength > MAX_IMPORT_BYTES) throw new Error("Each imported image must be 15 MB or smaller.");

  const dir = gameMediaDir(gameId);
  await mkdir(dir, { recursive: true });

  const id = ulid();
  const filename = `${id}.webp`;
  const thumbFilename = `${id}_t.webp`;
  const fullPath = resolveMediaFile(gameId, filename);
  const thumbPath = resolveMediaFile(gameId, thumbFilename);

  try {
    await sharp(file)
      .rotate()
      .resize({
        width: SCREENSHOT_MAX_DIMENSION,
        height: SCREENSHOT_MAX_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: SCREENSHOT_QUALITY })
      .toFile(fullPath);

    await sharp(file)
      .rotate()
      .resize({
        width: THUMBNAIL_MAX_DIMENSION,
        height: THUMBNAIL_MAX_DIMENSION,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: THUMBNAIL_QUALITY })
      .toFile(thumbPath);

    const [fullStat, thumbStat] = await Promise.all([stat(fullPath), stat(thumbPath)]);
    return { filename, thumbFilename, byteSize: fullStat.size + thumbStat.size };
  } catch (error) {
    await removeScreenshotFiles(gameId, filename);
    if (error instanceof Error && /unsupported|input|corrupt|invalid/i.test(error.message)) {
      throw new Error("Could not read that file as an image.");
    }
    throw error instanceof Error ? error : new Error("Could not process the screenshot.");
  }
}

export async function removeScreenshotFiles(gameId: string, filename: string): Promise<void> {
  const paths = [
    resolveMediaFile(gameId, filename),
    resolveMediaFile(gameId, thumbnailFilename(filename)),
  ];
  await Promise.all(
    paths.map(async (path) => {
      try {
        await unlink(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }),
  );
}

export async function removeGameMedia(gameId: string): Promise<void> {
  await rm(gameMediaDir(gameId), { recursive: true, force: true });
}
