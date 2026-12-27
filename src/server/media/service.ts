import { asc, count, eq } from "drizzle-orm";
import { MAX_SCREENSHOTS_PER_GAME, MAX_UPLOAD_BYTES } from "../../lib/config.ts";
import { newId } from "../../lib/ids.ts";
import { ForbiddenError } from "../auth/session.ts";
import type { SessionUser } from "../auth/session.ts";
import type { DB } from "../db/client.ts";
import { games, screenshots } from "../db/schema.ts";
import {
  MAX_UPLOAD_FILES,
  processScreenshot,
  removeScreenshotFiles,
  thumbnailFilename,
} from "./images.ts";
import type { ScreenshotDTO } from "./schemas.ts";

export interface UploadFileInput {
  name: string;
  type: string;
  bytes: Buffer;
}

export interface AddScreenshotsInput {
  gameId: string;
  uploadedBy: string;
  files: UploadFileInput[];
}

export function listGameScreenshots(db: DB, gameId: string): ScreenshotDTO[] {
  const rows = db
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

export async function addGameScreenshots(
  db: DB,
  input: AddScreenshotsInput,
): Promise<{ added: number }> {
  const { gameId, uploadedBy, files } = input;

  const game = db.select({ id: games.id }).from(games).where(eq(games.id, gameId)).get();
  if (!game) throw new Error("Game not found.");

  if (files.length === 0) throw new Error("Choose at least one screenshot to upload.");
  if (files.length > MAX_UPLOAD_FILES) {
    throw new Error(`You can upload up to ${MAX_UPLOAD_FILES} screenshots at once.`);
  }

  for (const file of files) {
    if (!file.type.startsWith("image/")) {
      throw new Error("Only image files can be uploaded.");
    }
    if (file.bytes.byteLength === 0) {
      throw new Error(`"${file.name}" is empty.`);
    }
    if (file.bytes.byteLength > MAX_UPLOAD_BYTES) {
      throw new Error("Each screenshot must be 15 MB or smaller.");
    }
  }

  const existing =
    db
      .select({ total: count() })
      .from(screenshots)
      .where(eq(screenshots.gameId, gameId))
      .get()?.total ?? 0;

  if (existing + files.length > MAX_SCREENSHOTS_PER_GAME) {
    throw new Error(`This game can have at most ${MAX_SCREENSHOTS_PER_GAME} screenshots.`);
  }

  const processed: string[] = [];
  try {
    for (const file of files) {
      const result = await processScreenshot(gameId, file.bytes);
      processed.push(result.filename);
    }
  } catch (error) {
    await Promise.all(processed.map((filename) => removeScreenshotFiles(gameId, filename)));
    throw error;
  }

  try {
    db.transaction((tx) => {
      for (const filename of processed) {
        tx.insert(screenshots)
          .values({
            id: newId(),
            gameId,
            filename,
            caption: "",
            uploadedBy,
            createdAt: new Date(),
          })
          .run();
      }
    });
  } catch (error) {
    await Promise.all(processed.map((filename) => removeScreenshotFiles(gameId, filename)));
    throw error;
  }

  return { added: processed.length };
}

async function fetchImageFromUrl(url: string): Promise<Buffer | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) return null;
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.startsWith("image/")) return null;
    const body = Buffer.from(await response.arrayBuffer());
    if (body.byteLength === 0) return null;
    if (body.byteLength > MAX_UPLOAD_BYTES) return null;
    return body;
  } catch {
    return null;
  }
}

export async function importGameScreenshotsFromUrls(
  db: DB,
  gameId: string,
  uploadedBy: string,
  urls: string[],
): Promise<{ added: number }> {
  const game = db.select({ id: games.id }).from(games).where(eq(games.id, gameId)).get();
  if (!game) throw new Error("Game not found.");
  if (urls.length === 0) return { added: 0 };

  const existing =
    db
      .select({ total: count() })
      .from(screenshots)
      .where(eq(screenshots.gameId, gameId))
      .get()?.total ?? 0;
  let remaining = MAX_SCREENSHOTS_PER_GAME - existing;
  if (remaining <= 0) return { added: 0 };

  const processed: string[] = [];
  for (const url of urls) {
    if (remaining <= 0) break;
    if (!url.startsWith("https://")) continue;
    const bytes = await fetchImageFromUrl(url);
    if (bytes === null) continue;
    let filename: string;
    try {
      filename = (await processScreenshot(gameId, bytes)).filename;
    } catch {
      continue;
    }
    processed.push(filename);
    remaining -= 1;
  }

  if (processed.length === 0) return { added: 0 };

  try {
    db.transaction((tx) => {
      for (const filename of processed) {
        tx.insert(screenshots)
          .values({
            id: newId(),
            gameId,
            filename,
            caption: "",
            uploadedBy,
            createdAt: new Date(),
          })
          .run();
      }
    });
  } catch (error) {
    await Promise.all(processed.map((filename) => removeScreenshotFiles(gameId, filename)));
    throw error;
  }

  return { added: processed.length };
}

export async function removeScreenshot(db: DB, id: string, user: SessionUser): Promise<void> {
  const row = db.select().from(screenshots).where(eq(screenshots.id, id)).get();
  if (!row) throw new Error("Screenshot not found.");
  if (row.uploadedBy !== user.id && !user.isAdmin) {
    throw new ForbiddenError(
      "Only the person who uploaded a screenshot or an admin can delete it.",
    );
  }
  db.delete(screenshots).where(eq(screenshots.id, id)).run();
  await removeScreenshotFiles(row.gameId, row.filename);
}
