import { dbDriver, getWorkersEnv } from "../db/platform.ts";
import {
  contentTypeForFilename,
  gameMediaDir,
  isSafeSegment,
  resolveMediaFile,
} from "./images.ts";

export interface OpenedMedia {
  body: ReadableStream<Uint8Array>;
  contentType: string;
}

function assertSafeObjectPath(gameId: string, filename: string): void {
  if (!isSafeSegment(gameId) || !isSafeSegment(filename)) {
    throw new Error("Invalid media path.");
  }
}

function objectKey(gameId: string, filename: string): string {
  assertSafeObjectPath(gameId, filename);
  return `${gameId}/${filename}`;
}

function mediaBucket() {
  const bucket = getWorkersEnv().MEDIA;
  if (!bucket) {
    throw new Error("Media storage binding is unavailable.");
  }
  return bucket;
}

async function saveMediaSqlite(
  gameId: string,
  filename: string,
  bytes: Uint8Array,
): Promise<void> {
  const path = resolveMediaFile(gameId, filename);
  const { mkdir, writeFile } = await import("node:fs/promises");
  await mkdir(gameMediaDir(gameId), { recursive: true });
  await writeFile(path, bytes);
}

async function deleteMediaObjectsSqlite(
  gameId: string,
  filenames: string[],
): Promise<void> {
  const { unlink, rmdir } = await import("node:fs/promises");
  await Promise.all(
    filenames.map(async (filename) => {
      const path = resolveMediaFile(gameId, filename);
      try {
        await unlink(path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }),
  );
  // Best-effort cleanup of the now-empty per-game directory; ignore failures
  // when other objects still live there.
  try {
    await rmdir(gameMediaDir(gameId));
  } catch {
    void 0;
  }
}

async function openMediaSqlite(
  gameId: string,
  filename: string,
): Promise<OpenedMedia | null> {
  const path = resolveMediaFile(gameId, filename);
  const { createReadStream } = await import("node:fs");
  const { stat } = await import("node:fs/promises");
  const { Readable } = await import("node:stream");
  let info;
  try {
    info = await stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  if (!info.isFile()) return null;
  const body = Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
  return { body, contentType: contentTypeForFilename(filename) };
}

async function openMediaD1(
  gameId: string,
  filename: string,
): Promise<OpenedMedia | null> {
  const key = objectKey(gameId, filename);
  const object = await mediaBucket().get(key);
  if (!object) return null;
  return {
    body: object.body as ReadableStream<Uint8Array>,
    contentType: object.httpMetadata?.contentType ?? contentTypeForFilename(filename),
  };
}

export async function saveMedia(
  gameId: string,
  filename: string,
  contentType: string,
  bytes: Uint8Array,
): Promise<void> {
  if (dbDriver() === "d1") {
    const key = objectKey(gameId, filename);
    await mediaBucket().put(key, bytes, { httpMetadata: { contentType } });
    return;
  }
  await saveMediaSqlite(gameId, filename, bytes);
}

export async function deleteMediaObjects(
  gameId: string,
  filenames: string[],
): Promise<void> {
  if (filenames.length === 0) return;
  if (dbDriver() === "d1") {
    const keys = filenames.map((filename) => objectKey(gameId, filename));
    await mediaBucket().delete(keys);
    return;
  }
  await deleteMediaObjectsSqlite(gameId, filenames);
}

export async function openMedia(
  gameId: string,
  filename: string,
): Promise<OpenedMedia | null> {
  if (dbDriver() === "d1") return await openMediaD1(gameId, filename);
  return await openMediaSqlite(gameId, filename);
}
