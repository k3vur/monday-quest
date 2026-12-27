import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { ulid } from "ulid";
import {
  MAX_IMPORT_BYTES,
  MAX_MEDIA_BYTES_TOTAL,
  MAX_SCREENSHOTS_PER_GAME,
} from "../../lib/config.ts";
import { newId } from "../../lib/ids.ts";
import { ForbiddenError } from "../auth/session.ts";
import type { SessionUser } from "../auth/session.ts";
import { runBatch } from "../db/batch.ts";
import type { DB } from "../db/client.ts";
import { appCounters, games, screenshots } from "../db/schema.ts";
import { fetchRawgImage, getRawgGameImageUrls } from "../rawg/service.ts";
import type { FetchedRawgImage } from "../rawg/service.ts";
import {
  extensionForImageContentType,
  hasImageSignature,
  isAllowedImageContentType,
  normalizeImageContentType,
} from "./images.ts";
import { deleteMediaObjects, saveMedia } from "./store.ts";
import type { ScreenshotDTO } from "./schemas.ts";

const MEDIA_BYTES_COUNTER = "media_bytes";
const QUOTA_MESSAGE = "Media storage quota reached. Ask an admin to free some space.";

export type FetchedImageInput = FetchedRawgImage | Uint8Array | null;

export interface ImportRawgScreenshotsOptions {
  quotaBytes?: number;
  getImageUrls?: (rawgId: number) => Promise<string[]>;
  fetchImage?: (url: string, maxBytes: number) => Promise<FetchedImageInput>;
}

export async function mediaUsageBytes(db: DB): Promise<number> {
  const row = await db
    .select({ value: appCounters.value })
    .from(appCounters)
    .where(eq(appCounters.name, MEDIA_BYTES_COUNTER))
    .get();
  return row?.value ?? 0;
}

async function reserveMediaBytes(
  db: DB,
  bytes: number,
  limit: number,
): Promise<boolean> {
  if (bytes <= 0) return false;
  // Lazy counter row creation; INSERT OR IGNORE is idempotent so concurrent
  // first imports cannot fail on the primary key.
  await db.run(sql`
    INSERT OR IGNORE INTO app_counters (name, value)
    VALUES (${MEDIA_BYTES_COUNTER}, 0)
  `);
  // Reserve bytes before writing the object. A crash between this guarded
  // bump and the object save drifts the counter HIGH (safe: it only makes the
  // quota stricter, never lets stored media exceed it).
  const updated = await db.all<{ value: number }>(sql`
    UPDATE app_counters
    SET value = value + ${bytes}
    WHERE name = ${MEDIA_BYTES_COUNTER} AND value + ${bytes} <= ${limit}
    RETURNING value
  `);
  return updated.length > 0;
}

async function releaseMediaBytes(db: DB, bytes: number): Promise<void> {
  if (bytes <= 0) return;
  await db
    .update(appCounters)
    .set({ value: sql`MAX(0, ${appCounters.value} - ${bytes})` })
    .where(eq(appCounters.name, MEDIA_BYTES_COUNTER))
    .run();
}

function counterDecrementStatement(
  db: DB,
  bytes: number,
): BatchItem<"sqlite"> {
  return db
    .update(appCounters)
    .set({ value: sql`MAX(0, ${appCounters.value} - ${bytes})` })
    .where(eq(appCounters.name, MEDIA_BYTES_COUNTER));
}

function detectContentTypeFromBytes(bytes: Uint8Array): string | null {
  for (const contentType of ["image/jpeg", "image/png", "image/webp"]) {
    if (hasImageSignature(bytes, contentType)) return contentType;
  }
  return null;
}

function resolveFetchedImage(
  value: FetchedImageInput,
): FetchedRawgImage | null {
  if (!value) return null;
  if (value instanceof Uint8Array) {
    if (value.byteLength === 0 || value.byteLength > MAX_IMPORT_BYTES) return null;
    const contentType = detectContentTypeFromBytes(value);
    if (!contentType) return null;
    return { bytes: value, contentType };
  }
  const contentType = normalizeImageContentType(value.contentType);
  if (!isAllowedImageContentType(contentType)) return null;
  if (value.bytes.byteLength === 0 || value.bytes.byteLength > MAX_IMPORT_BYTES) return null;
  if (!hasImageSignature(value.bytes, contentType)) return null;
  return { bytes: value.bytes, contentType };
}

export async function listGameScreenshots(db: DB, gameId: string): Promise<ScreenshotDTO[]> {
  const rows = await db
    .select()
    .from(screenshots)
    .where(eq(screenshots.gameId, gameId))
    .orderBy(asc(screenshots.createdAt), asc(screenshots.id))
    .all();

  return rows.map((row) => {
    const url = `/media/${row.gameId}/${row.filename}`;
    return {
      id: row.id,
      filename: row.filename,
      url,
      // Full images serve both roles; no separate thumbnail variant exists.
      thumbUrl: url,
      caption: row.caption,
      uploadedBy: row.uploadedBy,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

interface SavedImport {
  id: string;
  filename: string;
  bytes: number;
}

export async function importRawgScreenshots(
  db: DB,
  gameId: string,
  uploadedBy: string,
  rawgId: number,
  options: ImportRawgScreenshotsOptions = {},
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
  if ((await mediaUsageBytes(db)) >= quotaBytes) {
    throw new Error(QUOTA_MESSAGE);
  }

  const saved: SavedImport[] = [];

  async function discardObject(filename: string, bytes: number): Promise<void> {
    await deleteMediaObjects(gameId, [filename]);
    await releaseMediaBytes(db, bytes);
  }

  async function cleanupInserted(): Promise<void> {
    if (saved.length === 0) return;
    const ids = saved.map((item) => item.id);
    await deleteMediaObjects(
      gameId,
      saved.map((item) => item.filename),
    );
    const stillPresent = await db
      .select({ id: screenshots.id, bytes: screenshots.bytes })
      .from(screenshots)
      .where(inArray(screenshots.id, ids))
      .all();
    const presentIds = stillPresent.map((row) => row.id);
    const presentBytes = stillPresent.reduce((total, row) => total + (row.bytes ?? 0), 0);
    saved.length = 0;
    if (presentIds.length === 0) return;
    const statements: BatchItem<"sqlite">[] = [
      db.delete(screenshots).where(inArray(screenshots.id, presentIds)),
    ];
    if (presentBytes > 0) {
      statements.push(counterDecrementStatement(db, presentBytes));
    }
    await runBatch(db, statements);
  }

  let added = 0;
  for (const url of urls) {
    if (remaining <= 0) break;
    const usage = await mediaUsageBytes(db);
    if (usage >= quotaBytes) break;
    const maxBytes = Math.min(MAX_IMPORT_BYTES, quotaBytes - usage);
    const fetched = resolveFetchedImage(await fetchImage(url, maxBytes));
    if (!fetched) continue;
    const { contentType } = fetched;
    const ext = extensionForImageContentType(contentType);
    if (!ext) continue;
    const bytes = fetched.bytes;
    const byteSize = bytes.byteLength;
    const filename = `${ulid()}.${ext}`;

    if (!(await reserveMediaBytes(db, byteSize, quotaBytes))) {
      // Similar to the old pipeline: an image that would exceed the remaining
      // quota is skipped, and no more images are attempted.
      break;
    }

    try {
      await saveMedia(gameId, filename, contentType, bytes);
    } catch (error) {
      await deleteMediaObjects(gameId, [filename]).catch(() => undefined);
      await releaseMediaBytes(db, byteSize);
      await cleanupInserted();
      throw error;
    }

    const id = newId();
    const now = new Date();
    let inserted: { id: string }[];
    try {
      // Guarded insert replaces the old runMediaExclusive serialization: the
      // cap and game-existence check are re-evaluated atomically at insert
      // time, so a concurrent import/delete cannot leave an orphan row.
      inserted = await db.all<{ id: string }>(sql`
        INSERT INTO screenshots (id, game_id, filename, caption, uploaded_by, created_at, content_type, bytes)
        SELECT ${id}, ${gameId}, ${filename}, '', ${uploadedBy}, ${now.getTime()}, ${contentType}, ${byteSize}
        WHERE EXISTS (SELECT 1 FROM games WHERE id = ${gameId})
          AND (
            SELECT COUNT(*) FROM screenshots WHERE game_id = ${gameId}
          ) < ${MAX_SCREENSHOTS_PER_GAME}
        RETURNING id
      `);
    } catch (error) {
      await discardObject(filename, byteSize);
      await cleanupInserted();
      throw error;
    }

    if (inserted.length === 0) {
      await discardObject(filename, byteSize);
      const stillExists = await db
        .select({ id: games.id })
        .from(games)
        .where(eq(games.id, gameId))
        .get();
      if (!stillExists) {
        await cleanupInserted();
        throw new Error("Game not found.");
      }
      break;
    }

    saved.push({ id, filename, bytes: byteSize });
    added += 1;
    remaining -= 1;
  }

  return { added };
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
  const row = await db.select().from(screenshots).where(eq(screenshots.id, id)).get();
  if (!row) throw new Error("Screenshot not found.");
  if (row.uploadedBy !== user.id && !user.isAdmin) {
    throw new ForbiddenError(
      "Only the person who imported a screenshot or an admin can delete it.",
    );
  }
  const removeFiles =
    options.removeFiles ?? ((gameId: string, filename: string) => deleteMediaObjects(gameId, [filename]));
  // Objects are removed first so a failure leaves the DB row intact and the
  // deletion retryable.
  await removeFiles(row.gameId, row.filename);
  const statements: BatchItem<"sqlite">[] = [
    db.delete(screenshots).where(eq(screenshots.id, id)),
  ];
  const bytes = row.bytes ?? 0;
  if (bytes > 0) {
    statements.push(counterDecrementStatement(db, bytes));
  }
  await runBatch(db, statements);
}

function mediaFilenameCandidates(filename: string): string[] {
  const candidates = new Set<string>([filename]);
  if (filename.endsWith("_t.webp")) {
    const stripped = filename.slice(0, -"_t.webp".length);
    candidates.add(stripped);
    candidates.add(`${stripped}.webp`);
  }
  return [...candidates];
}

export async function findScreenshotFileRow(db: DB, gameId: string, filename: string) {
  return await db
    .select()
    .from(screenshots)
    .where(
      and(
        eq(screenshots.gameId, gameId),
        inArray(screenshots.filename, mediaFilenameCandidates(filename)),
      ),
    )
    .get();
}

export async function hasScreenshotFileRow(db: DB, gameId: string, filename: string): Promise<boolean> {
  return (await findScreenshotFileRow(db, gameId, filename)) !== undefined;
}
