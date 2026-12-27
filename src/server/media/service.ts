import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { and, asc, count, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import {
  MAX_IMPORT_BYTES,
  MAX_MEDIA_BYTES_TOTAL,
  MAX_SCREENSHOTS_PER_GAME,
} from "../../lib/config.ts";
import { newId } from "../../lib/ids.ts";
import { ForbiddenError } from "../auth/session.ts";
import type { SessionUser } from "../auth/session.ts";
import type { DB } from "../db/client.ts";
import type * as schema from "../db/schema.ts";
import { games, screenshots } from "../db/schema.ts";
import { fetchRawgImage, getRawgGameImageUrls } from "../rawg/service.ts";
import {
  mediaRoot,
  processScreenshot,
  removeScreenshotFiles,
  thumbnailFilename,
} from "./images.ts";
import type { ProcessedScreenshot } from "./images.ts";
import type { ScreenshotDTO } from "./schemas.ts";

export interface ImportRawgScreenshotsOptions {
  quotaBytes?: number;
  getImageUrls?: (rawgId: number) => Promise<string[]>;
  fetchImage?: (url: string, maxBytes: number) => Promise<Buffer | null>;
}

let mediaQueue: Promise<void> = Promise.resolve();

export function runMediaExclusive<T>(operation: () => Promise<T>): Promise<T> {
  const result = mediaQueue.then(operation);
  mediaQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function directoryBytes(path: string): Promise<number> {
  let entries: Dirent[];
  try {
    entries = await readdir(path, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
    throw error;
  }
  let total = 0;
  for (const entry of entries) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) total += await directoryBytes(child);
    else if (entry.isFile()) total += (await stat(child)).size;
  }
  return total;
}

export async function mediaUsageBytes(): Promise<number> {
  return directoryBytes(mediaRoot());
}

export async function listGameScreenshots(db: DB, gameId: string): Promise<ScreenshotDTO[]> {
  const rows = await db
    .select()
    .from(screenshots)
    .where(eq(screenshots.gameId, gameId))
    .orderBy(asc(screenshots.createdAt), asc(screenshots.id))
    .all();

  return rows.map((row) => ({
    id: row.id,
    filename: row.filename,
    url: `/media/${row.gameId}/${row.filename}`,
    thumbUrl: `/media/${row.gameId}/${thumbnailFilename(row.filename)}`,
    caption: row.caption,
    uploadedBy: row.uploadedBy,
    createdAt: row.createdAt.toISOString(),
  }));
}

async function importRawgScreenshotsLocked(
  db: DB,
  gameId: string,
  uploadedBy: string,
  rawgId: number,
  options: ImportRawgScreenshotsOptions,
): Promise<{ added: number }> {
  const game = await db.select({ id: games.id }).from(games).where(eq(games.id, gameId)).get();
  if (!game) throw new Error("Game not found.");

  const getImageUrls = options.getImageUrls ?? getRawgGameImageUrls;
  const fetchImage = options.fetchImage ?? fetchRawgImage;
  const urls = await getImageUrls(rawgId);
  if (urls.length === 0) return { added: 0 };

  const existing =
    (await db
      .select({ total: count() })
      .from(screenshots)
      .where(eq(screenshots.gameId, gameId))
      .get())?.total ?? 0;
  let remaining = MAX_SCREENSHOTS_PER_GAME - existing;
  if (remaining <= 0) return { added: 0 };

  const quotaBytes = Math.max(0, options.quotaBytes ?? MAX_MEDIA_BYTES_TOTAL);
  let usage = await mediaUsageBytes();
  if (usage >= quotaBytes) {
    throw new Error("Media storage quota reached. Ask an admin to free some space.");
  }

  const processed: ProcessedScreenshot[] = [];
  for (const url of urls) {
    if (remaining <= 0 || usage >= quotaBytes) break;
    const bytes = await fetchImage(url, Math.min(MAX_IMPORT_BYTES, quotaBytes - usage));
    if (!bytes) continue;
    let result: ProcessedScreenshot;
    try {
      result = await processScreenshot(gameId, bytes);
    } catch {
      continue;
    }
    if (usage + result.byteSize > quotaBytes) {
      await removeScreenshotFiles(gameId, result.filename);
      break;
    }
    processed.push(result);
    usage += result.byteSize;
    remaining -= 1;
  }

  if (processed.length === 0) return { added: 0 };
  let inserted: ProcessedScreenshot[] = [];
  try {
    await (db as unknown as BetterSQLite3Database<typeof schema>).transaction(
      (tx) => {
        const game = tx.select({ id: games.id }).from(games).where(eq(games.id, gameId)).get();
        if (!game) throw new Error("Game not found.");
        const current =
          tx
            .select({ total: count() })
            .from(screenshots)
            .where(eq(screenshots.gameId, gameId))
            .get()?.total ?? 0;
        const allowed = Math.max(
          0,
          Math.min(processed.length, MAX_SCREENSHOTS_PER_GAME - current),
        );
        inserted = processed.slice(0, allowed);
        for (const result of inserted) {
          tx.insert(screenshots)
            .values({
              id: newId(),
              gameId,
              filename: result.filename,
              caption: "",
              uploadedBy,
              createdAt: new Date(),
            })
            .run();
        }
      },
      { behavior: "immediate" },
    );
  } catch (error) {
    await Promise.all(processed.map((result) => removeScreenshotFiles(gameId, result.filename)));
    throw error;
  }

  await Promise.all(
    processed
      .filter((result) => !inserted.includes(result))
      .map((result) => removeScreenshotFiles(gameId, result.filename)),
  );
  return { added: inserted.length };
}

export async function importRawgScreenshots(
  db: DB,
  gameId: string,
  uploadedBy: string,
  rawgId: number,
  options: ImportRawgScreenshotsOptions = {},
): Promise<{ added: number }> {
  return await runMediaExclusive(() =>
    importRawgScreenshotsLocked(db, gameId, uploadedBy, rawgId, options),
  );
}

export interface RemoveScreenshotOptions {
  removeFiles?: (gameId: string, filename: string) => Promise<void>;
}

export async function removeScreenshot(
  db: DB,
  id: string,
  user: SessionUser,
  options: RemoveScreenshotOptions = {},
): Promise<void> {
  return await runMediaExclusive(async () => {
    const row = await db.select().from(screenshots).where(eq(screenshots.id, id)).get();
    if (!row) throw new Error("Screenshot not found.");
    if (row.uploadedBy !== user.id && !user.isAdmin) {
      throw new ForbiddenError(
        "Only the person who imported a screenshot or an admin can delete it.",
      );
    }
    const removeFiles = options.removeFiles ?? removeScreenshotFiles;
    await removeFiles(row.gameId, row.filename);
    await db.delete(screenshots).where(eq(screenshots.id, id)).run();
  });
}

export async function hasScreenshotFileRow(db: DB, gameId: string, filename: string): Promise<boolean> {
  const fullFilename = filename.endsWith("_t.webp")
    ? `${filename.slice(0, -"_t.webp".length)}.webp`
    : filename;
  return (
    (await db
      .select({ id: screenshots.id })
      .from(screenshots)
      .where(
        and(eq(screenshots.gameId, gameId), eq(screenshots.filename, fullFilename)),
      )
      .get()) !== undefined
  );
}
