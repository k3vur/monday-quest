import { and, asc, desc, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { newId } from "../../lib/ids.ts";
import type { GameStatus, GameSummary, SwipeCard } from "../../lib/types.ts";
import type { DB } from "../db/client.ts";
import type * as schema from "../db/schema.ts";
import { casts, games, rounds, screenshots, swipes, vetoes } from "../db/schema.ts";
import {
  castValidationError,
  flagValidationError,
  isBlocked,
  memberFlagCount,
  unspentBudget,
  type StandingEntry,
} from "./engine.ts";
import { ensureOpenRound, parseStandings } from "./rounds.ts";

export type GameRow = typeof games.$inferSelect;

export interface CastResult {
  unspentPoints: number;
}

export interface RoundState {
  round: {
    id: string;
    status: "open" | "picking";
    unspentPoints: number;
    standings?: StandingEntry[];
  };
  ranked: GameSummary[];
}

export function mediaUrl(gameId: string, filename: string): string {
  return `/media/${gameId}/${filename}`;
}

export function mediaThumbUrl(gameId: string, filename: string): string {
  const thumb = filename.endsWith(".webp")
    ? `${filename.slice(0, -".webp".length)}_t.webp`
    : `${filename}_t.webp`;
  return `/media/${gameId}/${thumb}`;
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

  return gameRows.map((game) => {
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
        ? mediaThumbUrl(game.id, firstShot.filename)
        : null,
    };
  });
}

export async function getRoundStateFor(
  db: DB,
  userId: string,
): Promise<RoundState> {
  const picking = await db
    .select()
    .from(rounds)
    .where(eq(rounds.status, "picking"))
    .orderBy(desc(rounds.openedAt))
    .get();
  const current = picking ?? (await ensureOpenRound(db));
  const activeCasts = await db
    .select()
    .from(casts)
    .where(and(eq(casts.roundId, current.id), eq(casts.status, "active")))
    .all();
  const unspentPoints = unspentBudget(userId, activeCasts, current.id);

  const backlogGames = await db
    .select()
    .from(games)
    .where(eq(games.status, "backlog"))
    .all();
  const createdAtById = new Map(
    backlogGames.map((game) => [game.id, game.createdAt.getTime()]),
  );
  const ranked = (await buildSummaries(db, userId, backlogGames)).sort(
    (a, b) =>
      b.score - a.score ||
      (createdAtById.get(a.id) ?? 0) - (createdAtById.get(b.id) ?? 0),
  );

  if (current.status === "picking") {
    return {
      round: {
        id: current.id,
        status: "picking",
        unspentPoints,
        standings: parseStandings(current.standingsJson),
      },
      ranked,
    };
  }
  return {
    round: { id: current.id, status: "open", unspentPoints },
    ranked,
  };
}

export async function castPointsFor(
  db: DB,
  userId: string,
  gameId: string,
  points: number,
): Promise<CastResult> {
  return await (db as unknown as BetterSQLite3Database<typeof schema>).transaction((tx) => {
    const game = tx.select().from(games).where(eq(games.id, gameId)).get();
    if (!game) throw new Error("Game not found.");
    const picking = tx
      .select()
      .from(rounds)
      .where(eq(rounds.status, "picking"))
      .get();
    if (picking) {
      throw new Error("Voting is closed while the group picks the next game.");
    }
    if (game.status !== "backlog") {
      throw new Error("Only backlog games can receive points.");
    }
    let round = tx
      .select()
      .from(rounds)
      .where(eq(rounds.status, "open"))
      .orderBy(desc(rounds.openedAt))
      .get();
    if (!round) {
      const created = tx
        .insert(rounds)
        .values({ id: newId(), status: "open", openedAt: new Date() })
        .returning()
        .get();
      if (!created) throw new Error("Could not open a voting round.");
      round = created;
    }
    const activeCasts = tx
      .select()
      .from(casts)
      .where(eq(casts.status, "active"))
      .all();
    const error = castValidationError({
      userId,
      gameId,
      points,
      gameStatus: game.status,
      roundStatus: round.status,
      roundId: round.id,
      casts: activeCasts,
    });
    if (error) throw new Error(error);

    tx.insert(casts)
      .values({
        id: newId(),
        userId,
        gameId,
        roundId: round.id,
        points,
        carried: false,
        status: "active",
        castAt: new Date(),
      })
      .run();

    const updatedCasts = tx
      .select()
      .from(casts)
      .where(eq(casts.status, "active"))
      .all();
    return { unspentPoints: unspentBudget(userId, updatedCasts, round.id) };
  });
}

export async function revokePointsFor(
  db: DB,
  userId: string,
  castId: string,
): Promise<CastResult> {
  return await (db as unknown as BetterSQLite3Database<typeof schema>).transaction((tx) => {
    const picking = tx
      .select()
      .from(rounds)
      .where(eq(rounds.status, "picking"))
      .get();
    if (picking) {
      throw new Error("Voting is closed while the group picks the next game.");
    }
    const cast = tx.select().from(casts).where(eq(casts.id, castId)).get();
    if (!cast || cast.userId !== userId) throw new Error("Cast not found.");
    if (cast.status !== "active") {
      throw new Error("That cast can no longer be revoked.");
    }
    const round = tx
      .select()
      .from(rounds)
      .where(eq(rounds.status, "open"))
      .orderBy(desc(rounds.openedAt))
      .get();
    if (!round) throw new Error("Voting is not open right now.");

    tx.update(casts)
      .set({ status: "revoked", revokedAt: new Date() })
      .where(eq(casts.id, cast.id))
      .run();

    const activeCasts = tx
      .select()
      .from(casts)
      .where(eq(casts.status, "active"))
      .all();
    return { unspentPoints: unspentBudget(userId, activeCasts, round.id) };
  });
}

export async function uncastPointFor(
  db: DB,
  userId: string,
  gameId: string,
): Promise<CastResult> {
  return await (db as unknown as BetterSQLite3Database<typeof schema>).transaction((tx) => {
    const picking = tx
      .select()
      .from(rounds)
      .where(eq(rounds.status, "picking"))
      .get();
    if (picking) {
      throw new Error("Voting is closed while the group picks the next game.");
    }
    const game = tx.select().from(games).where(eq(games.id, gameId)).get();
    if (!game) throw new Error("Game not found.");
    if (game.status !== "backlog") {
      throw new Error("Only backlog games can receive points.");
    }
    const round = tx
      .select()
      .from(rounds)
      .where(eq(rounds.status, "open"))
      .orderBy(desc(rounds.openedAt))
      .get();
    if (!round) throw new Error("Voting is not open right now.");

    const mine = tx
      .select()
      .from(casts)
      .where(
        and(
          eq(casts.userId, userId),
          eq(casts.gameId, gameId),
          eq(casts.roundId, round.id),
          eq(casts.status, "active"),
        ),
      )
      .all();
    if (mine.length === 0) {
      throw new Error("You have no points on this game to remove.");
    }
    const sorted = [...mine].sort(
      (a, b) =>
        Number(a.carried) - Number(b.carried) ||
        b.castAt.getTime() - a.castAt.getTime(),
    );
    const target = sorted[0];
    if (!target) throw new Error("You have no points on this game to remove.");
    if (target.points > 1) {
      tx.update(casts)
        .set({ points: target.points - 1 })
        .where(eq(casts.id, target.id))
        .run();
    } else {
      tx.update(casts)
        .set({ status: "revoked", revokedAt: new Date() })
        .where(eq(casts.id, target.id))
        .run();
    }

    const activeCasts = tx
      .select()
      .from(casts)
      .where(eq(casts.status, "active"))
      .all();
    return { unspentPoints: unspentBudget(userId, activeCasts, round.id) };
  });
}

export async function flagGameFor(
  db: DB,
  userId: string,
  gameId: string,
): Promise<void> {
  await (db as unknown as BetterSQLite3Database<typeof schema>).transaction((tx) => {
    const game = tx.select().from(games).where(eq(games.id, gameId)).get();
    if (!game) throw new Error("Game not found.");
    if (game.status !== "backlog") {
      throw new Error("Only backlog games can be flagged.");
    }
    const existing = tx
      .select()
      .from(vetoes)
      .where(and(eq(vetoes.gameId, gameId), eq(vetoes.userId, userId)))
      .get();
    const myFlags = tx
      .select()
      .from(vetoes)
      .where(eq(vetoes.userId, userId))
      .all();
    const error = flagValidationError({
      gameStatus: game.status,
      alreadyFlagged: Boolean(existing),
      memberFlagCount: memberFlagCount(userId, myFlags),
    });
    if (error) throw new Error(error);
    if (existing) return;
    tx.insert(vetoes)
      .values({ gameId, userId, createdAt: new Date() })
      .run();
  });
}

export async function unflagGameFor(
  db: DB,
  userId: string,
  gameId: string,
): Promise<void> {
  await (db as unknown as BetterSQLite3Database<typeof schema>).transaction((tx) => {
    const game = tx.select().from(games).where(eq(games.id, gameId)).get();
    if (!game) throw new Error("Game not found.");
    if (game.status !== "backlog") {
      throw new Error("Only backlog games can be flagged.");
    }
    tx.delete(vetoes)
      .where(and(eq(vetoes.gameId, gameId), eq(vetoes.userId, userId)))
      .run();
  });
}

export async function getSwipeDeckFor(
  db: DB,
  userId: string,
): Promise<SwipeCard[]> {
  const swipedIds = new Set(
    (
      await db
        .select({ gameId: swipes.gameId })
        .from(swipes)
        .where(eq(swipes.userId, userId))
        .all()
    ).map((row) => row.gameId),
  );
  const deckGames = (
    await db
      .select()
      .from(games)
      .where(eq(games.status, "backlog"))
      .orderBy(desc(games.createdAt))
      .all()
  ).filter((game) => !swipedIds.has(game.id));
  if (deckGames.length === 0) return [];

  const summaryById = new Map(
    (await buildSummaries(db, userId, deckGames)).map((summary) => [
      summary.id,
      summary,
    ]),
  );
  const allShots = await db
    .select()
    .from(screenshots)
    .orderBy(asc(screenshots.createdAt), asc(screenshots.id))
    .all();

  return deckGames.map((game) => {
    const summary = summaryById.get(game.id);
    if (!summary) throw new Error("Could not build swipe card.");
    return {
      ...summary,
      screenshots: allShots
        .filter((shot) => shot.gameId === game.id)
        .map((shot) => ({
          id: shot.id,
          url: mediaUrl(game.id, shot.filename),
          thumbUrl: mediaThumbUrl(game.id, shot.filename),
          caption: shot.caption,
        })),
    };
  });
}

export async function recordSwipeFor(
  db: DB,
  userId: string,
  gameId: string,
  liked: boolean,
): Promise<void> {
  await (db as unknown as BetterSQLite3Database<typeof schema>).transaction((tx) => {
    const game = tx.select().from(games).where(eq(games.id, gameId)).get();
    if (!game) throw new Error("Game not found.");
    if (game.status !== "backlog") {
      throw new Error("Only backlog games can be swiped.");
    }
    tx.insert(swipes)
      .values({ gameId, userId, liked, createdAt: new Date() })
      .onConflictDoUpdate({
        target: [swipes.gameId, swipes.userId],
        set: { liked },
      })
      .run();
  });
}

export async function resetMySwipesFor(db: DB, userId: string): Promise<void> {
  await db.delete(swipes).where(eq(swipes.userId, userId)).run();
}

