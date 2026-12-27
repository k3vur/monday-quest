import { and, asc, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { MAX_GAMES_TOTAL } from "../../lib/config.ts";
import { newId } from "../../lib/ids.ts";
import type { GameDetail, GameStatus, GameSummary } from "../../lib/types.ts";
import { ForbiddenError } from "../auth/session.ts";
import type { SessionUser } from "../auth/session.ts";
import { runBatch } from "../db/batch.ts";
import type { DB } from "../db/client.ts";
import {
  appCounters,
  casts,
  gameRatings,
  games,
  pitches,
  screenshots,
  swipes,
  users,
  vetoes,
} from "../db/schema.ts";
import {
  importRawgScreenshots,
  listGameScreenshots,
} from "../media/service.ts";
import { deleteMediaObjects } from "../media/store.ts";
import { isBlocked } from "../voting/engine.ts";
import { closeOpenRound } from "../voting/rounds.ts";
import { mediaThumbUrl } from "../voting/service.ts";

export type GameRow = typeof games.$inferSelect;

export interface GameFormValues {
  title: string;
  platform: string;
  minPlayers: number | null;
  maxPlayers: number | null;
  pitch: string;
  trailerYoutubeId: string | null;
  rawgId?: number | null;
}

export interface CreateGameOptions {
  maxGames?: number;
  importScreenshots?: (
    db: DB,
    gameId: string,
    userId: string,
    rawgId: number,
  ) => Promise<{ added: number }>;
}

export interface FinishGameResult {
  pickPending: boolean;
}

async function buildSummaries(
  db: DB,
  userId: string,
  gameRows: readonly GameRow[],
): Promise<GameSummary[]> {
  if (gameRows.length === 0) return [];
  const activeCasts = await db
    .select()
    .from(casts)
    .where(eq(casts.status, "active"))
    .all();
  const allVetoes = await db.select().from(vetoes).all();
  const allScreenshots = await db
    .select()
    .from(screenshots)
    .orderBy(asc(screenshots.createdAt), asc(screenshots.id))
    .all();

  return Promise.all(gameRows.map(async (game) => {
    const gameCasts = activeCasts.filter((cast) => cast.gameId === game.id);
    const myPoints = gameCasts
      .filter((cast) => cast.userId === userId)
      .reduce((total, cast) => total + cast.points, 0);
    const gameFlags = allVetoes.filter((veto) => veto.gameId === game.id);
    const flagCount = gameFlags.length;
    const gameShots = allScreenshots.filter((shot) => shot.gameId === game.id);
    const firstShot = gameShots[0];
    return {
      id: game.id,
      title: game.title,
      platform: game.platform,
      minPlayers: game.minPlayers,
      maxPlayers: game.maxPlayers,
      status: game.status as GameStatus,
      pitch: game.pitch,
      trailerYoutubeId: game.trailerYoutubeId,
      score: gameCasts.reduce((total, cast) => total + cast.points, 0),
      myPoints,
      myFlag: gameFlags.some((veto) => veto.userId === userId),
      flagCount,
      blocked: isBlocked(flagCount),
      screenshotCount: gameShots.length,
      coverThumb: firstShot
        ? await mediaThumbUrl(game.id, firstShot.filename)
        : null,
    };
  }));
}

function sortSummaries(
  summaries: GameSummary[],
  rows: readonly GameRow[],
): GameSummary[] {
  const createdAtById = new Map(
    rows.map((row) => [row.id, row.createdAt.getTime()]),
  );
  return [...summaries].sort(
    (a, b) =>
      b.score - a.score ||
      (createdAtById.get(a.id) ?? 0) - (createdAtById.get(b.id) ?? 0),
  );
}

export async function listGamesFor(
  db: DB,
  userId: string,
  status?: GameStatus,
): Promise<GameSummary[]> {
  const rows = status
    ? await db.select().from(games).where(eq(games.status, status)).all()
    : await db.select().from(games).all();
  return sortSummaries(await buildSummaries(db, userId, rows), rows);
}

export async function getGameFor(db: DB, userId: string, id: string): Promise<GameDetail> {
  const game = await db.select().from(games).where(eq(games.id, id)).get();
  if (!game) throw new Error("Game not found.");
  const summary = (await buildSummaries(db, userId, [game]))[0];
  if (!summary) throw new Error("Game not found.");

  const userRows = await db.select().from(users).all();
  const nameById = new Map(userRows.map((row) => [row.id, row.name]));

  const activeCasts = await db
    .select()
    .from(casts)
    .where(and(eq(casts.gameId, id), eq(casts.status, "active")))
    .all();

  const pointsByUser = new Map<string, number>();
  for (const cast of activeCasts) {
    pointsByUser.set(cast.userId, (pointsByUser.get(cast.userId) ?? 0) + cast.points);
  }
  const casters = [...pointsByUser.entries()]
    .map(([casterId, points]) => ({
      userId: casterId,
      name: nameById.get(casterId) ?? "Unknown",
      points,
    }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));

  const myCasts = activeCasts
    .filter((cast) => cast.userId === userId)
    .sort(
      (a, b) =>
        a.castAt.getTime() - b.castAt.getTime() || a.id.localeCompare(b.id),
    )
    .map((cast) => ({
      id: cast.id,
      points: cast.points,
      castAt: cast.castAt.toISOString(),
    }));

  const flagRows = await db
    .select()
    .from(vetoes)
    .where(eq(vetoes.gameId, id))
    .orderBy(asc(vetoes.createdAt))
    .all();
  const flaggers = flagRows.map((veto) => nameById.get(veto.userId) ?? "Unknown");

  const ratingRows = await db
    .select()
    .from(gameRatings)
    .where(eq(gameRatings.gameId, id))
    .all();
  const ratingCount = ratingRows.length;
  const ratingTotal = ratingRows.reduce((total, row) => total + row.stars, 0);
  const average =
    ratingCount === 0 ? 0 : Math.round((ratingTotal / ratingCount) * 100) / 100;
  const mine =
    ratingRows.find((row) => row.userId === userId)?.stars ?? null;

  const screenshotsList = (await listGameScreenshots(db, id)).map((shot) => ({
    id: shot.id,
    url: shot.url,
    thumbUrl: shot.thumbUrl,
    caption: shot.caption,
  }));

  const pitchRows = await db
    .select()
    .from(pitches)
    .where(eq(pitches.gameId, id))
    .orderBy(asc(pitches.createdAt), asc(pitches.id))
    .all();
  const pitchList = pitchRows.map((pitch) => ({
    id: pitch.id,
    text: pitch.text,
    authorName: nameById.get(pitch.userId) ?? "Unknown",
    mine: pitch.userId === userId,
    createdAt: pitch.createdAt.toISOString(),
  }));

  return {
    ...summary,
    createdAt: game.createdAt.toISOString(),
    startedAt: game.startedAt ? game.startedAt.toISOString() : null,
    finishedAt: game.finishedAt ? game.finishedAt.toISOString() : null,
    createdBy: nameById.get(game.createdBy) ?? "Unknown",
    createdById: game.createdBy,
    screenshots: screenshotsList,
    casters,
    myCasts,
    flaggers,
    ratings: { average, mine, count: ratingCount },
    pitches: pitchList,
  };
}

export async function createGameFor(
  db: DB,
  userId: string,
  values: GameFormValues,
  options: CreateGameOptions = {},
): Promise<{ id: string }> {
  const id = newId();
  const maxGames = options.maxGames ?? MAX_GAMES_TOTAL;
  const now = new Date();
  // Guarded insert: the cap check and row write are one atomic statement, so
  // two concurrent creates cannot both slip under the limit.
  const inserted = await db.all<{ id: string }>(sql`
    INSERT INTO games (
      id, title, platform, min_players, max_players, status, pitch,
      trailer_youtube_id, rawg_id, cover_url, created_by, created_at
    )
    SELECT
      ${id}, ${values.title}, ${values.platform}, ${values.minPlayers},
      ${values.maxPlayers}, 'backlog', ${values.pitch}, ${values.trailerYoutubeId},
      ${values.rawgId ?? null}, NULL, ${userId}, ${now.getTime()}
    WHERE (SELECT COUNT(*) FROM games) < ${maxGames}
    RETURNING id
  `);
  if (inserted.length === 0) {
    throw new Error("The group game limit has been reached.");
  }

  if (values.rawgId !== null && values.rawgId !== undefined) {
    const importScreenshots = options.importScreenshots ?? importRawgScreenshots;
    try {
      await importScreenshots(db, id, userId, values.rawgId);
    } catch {
      console.error(
        `[mondayquest] RAWG screenshot import failed for game ${id} (rawgId ${values.rawgId}).`,
      );
    }
  }
  return { id };
}

export async function updateGameFor(db: DB, id: string, values: GameFormValues): Promise<void> {
  const existing = await db.select({ id: games.id }).from(games).where(eq(games.id, id)).get();
  if (!existing) throw new Error("Game not found.");
  await db.update(games)
    .set({
      title: values.title,
      platform: values.platform,
      minPlayers: values.minPlayers,
      maxPlayers: values.maxPlayers,
      pitch: values.pitch,
      trailerYoutubeId: values.trailerYoutubeId,
    })
    .where(eq(games.id, id))
    .run();
}

export interface DeleteGameOptions {
  removeMedia?: (gameId: string) => Promise<void>;
}

export async function deleteGameFor(
  db: DB,
  id: string,
  options: DeleteGameOptions = {},
): Promise<void> {
  const existing = await db.select({ id: games.id }).from(games).where(eq(games.id, id)).get();
  if (!existing) throw new Error("Game not found.");
  const screenshotRows = await db
    .select({ filename: screenshots.filename, bytes: screenshots.bytes })
    .from(screenshots)
    .where(eq(screenshots.gameId, id))
    .all();
  const mediaBytes = screenshotRows.reduce((total, row) => total + (row.bytes ?? 0), 0);
  const removeMedia =
    options.removeMedia ??
    ((gameId: string) =>
      deleteMediaObjects(
        gameId,
        screenshotRows.map((row) => row.filename),
      ));
  // Store objects first: a storage failure leaves all rows intact and the
  // deletion retryable (no untracked objects, no orphaned metadata).
  await removeMedia(id);
  const statements: BatchItem<"sqlite">[] = [
    db.delete(casts).where(eq(casts.gameId, id)),
    db.delete(vetoes).where(eq(vetoes.gameId, id)),
    db.delete(swipes).where(eq(swipes.gameId, id)),
    db.delete(gameRatings).where(eq(gameRatings.gameId, id)),
    db.delete(pitches).where(eq(pitches.gameId, id)),
    db.delete(screenshots).where(eq(screenshots.gameId, id)),
    db.delete(games).where(eq(games.id, id)),
  ];
  if (mediaBytes > 0) {
    statements.push(
      db
        .update(appCounters)
        .set({ value: sql`MAX(0, ${appCounters.value} - ${mediaBytes})` })
        .where(eq(appCounters.name, "media_bytes")),
    );
  }
  await runBatch(db, statements);
}

export async function startPlayingFor(db: DB, gameId: string): Promise<void> {
  const updated = await db
    .update(games)
    .set({ status: "playing", startedAt: new Date() })
    .where(
      and(
        eq(games.id, gameId),
        eq(games.status, "chosen"),
        sql`NOT EXISTS (SELECT 1 FROM games WHERE status = 'playing')`,
      ),
    )
    .returning({ id: games.id });
  if (updated.length > 0) return;

  // Zero rows means the guarded write lost a race or the pre-state was
  // invalid; re-read and surface the same error the transaction threw.
  const game = await db.select().from(games).where(eq(games.id, gameId)).get();
  if (!game) throw new Error("Game not found.");
  if (game.status !== "chosen") {
    throw new Error("Only a chosen game can be started.");
  }
  throw new Error("Another game is already playing. Finish it before starting this one.");
}

function assertValidStars(stars: number): void {
  if (!Number.isInteger(stars) || stars < 1 || stars > 5) {
    throw new Error("Rating must be between 1 and 5 stars.");
  }
}

export async function finishGameFor(
  db: DB,
  userId: string,
  gameId: string,
  stars?: number,
): Promise<FinishGameResult> {
  if (stars !== undefined) assertValidStars(stars);

  const now = new Date();
  const updated = await db
    .update(games)
    .set({ status: "finished", finishedAt: now })
    .where(and(eq(games.id, gameId), eq(games.status, "playing")))
    .returning({ id: games.id });
  if (updated.length === 0) {
    const game = await db.select().from(games).where(eq(games.id, gameId)).get();
    if (!game) throw new Error("Game not found.");
    throw new Error("Only a playing game can be finished.");
  }

  if (stars !== undefined) {
    await runBatch(db, [
      db
        .insert(gameRatings)
        .values({ gameId, userId, stars, createdAt: now })
        .onConflictDoUpdate({
          target: [gameRatings.gameId, gameRatings.userId],
          set: { stars, createdAt: now },
        }),
    ]);
  }

  // Ordering trade-off: the guarded game update wins a double-finish race and
  // is committed before the round closes. A crash after it leaves a finished
  // game with the round still open, recoverable by the next pick/finish (an
  // admin forced close or the next lifecycle action closes it). The old order
  // could roll back the finish and strand a round in 'picking' with a
  // still-playing game. closeOpenRound is idempotent, so call it always.
  const closed = await closeOpenRound(db, { reason: "finish" });
  return { pickPending: closed.roundId !== null };
}

export async function rateGameFor(
  db: DB,
  userId: string,
  gameId: string,
  stars: number,
): Promise<void> {
  assertValidStars(stars);
  const game = await db.select().from(games).where(eq(games.id, gameId)).get();
  if (!game) throw new Error("Game not found.");
  if (game.status !== "finished") {
    throw new Error("Only finished games can be rated.");
  }
  const now = new Date();
  await db
    .insert(gameRatings)
    .values({ gameId, userId, stars, createdAt: now })
    .onConflictDoUpdate({
      target: [gameRatings.gameId, gameRatings.userId],
      set: { stars, createdAt: now },
    })
    .run();
}

export async function addPitchFor(
  db: DB,
  userId: string,
  gameId: string,
  text: string,
): Promise<{ id: string }> {
  const game = await db
    .select({ id: games.id, createdBy: games.createdBy })
    .from(games)
    .where(eq(games.id, gameId))
    .get();
  if (!game) throw new Error("Game not found.");
  if (game.createdBy === userId) {
    throw new Error(
      "This is your game — your pitch is the suggester's pitch. Edit the game to change it.",
    );
  }
  const existing = await db
    .select({ id: pitches.id })
    .from(pitches)
    .where(and(eq(pitches.gameId, gameId), eq(pitches.userId, userId)))
    .get();
  if (existing) throw new Error("You already added a pitch for this game.");
  const id = newId();
  await db.insert(pitches)
    .values({ id, gameId, userId, text, createdAt: new Date() })
    .run();
  return { id };
}

export async function editPitchFor(
  db: DB,
  userId: string,
  id: string,
  text: string,
): Promise<void> {
  const row = await db.select().from(pitches).where(eq(pitches.id, id)).get();
  if (!row) throw new Error("Pitch not found.");
  if (row.userId !== userId) {
    throw new ForbiddenError("You can only edit your own pitch.");
  }
  await db.update(pitches)
    .set({ text, editedAt: new Date() })
    .where(eq(pitches.id, id))
    .run();
}

export async function deletePitchFor(db: DB, user: SessionUser, id: string): Promise<void> {
  const row = await db.select().from(pitches).where(eq(pitches.id, id)).get();
  if (!row) throw new Error("Pitch not found.");
  if (row.userId !== user.id && !user.isAdmin) {
    throw new ForbiddenError(
      "Only the person who wrote a pitch or an admin can delete it.",
    );
  }
  await db.delete(pitches).where(eq(pitches.id, id)).run();
}
