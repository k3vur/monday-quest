import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  BUDGET_PER_ROUND,
  NOPE_LIMIT,
  PER_GAME_CAP,
} from "../../lib/config.ts";
import { newId } from "../../lib/ids.ts";
import type { GameStatus, GameSummary, SwipeCard } from "../../lib/types.ts";
import { splitVotingTiers, votingTiersOrdered } from "../../components/VotingOrder.ts";
import type { DB } from "../db/client.ts";
import { casts, games, rounds, screenshots, swipes, vetoes } from "../db/schema.ts";
import {
  castValidationError,
  flagValidationError,
  isBlocked,
  memberFlagCount,
  unspentBudget,
  type StandingEntry,
} from "./engine.ts";
import { ensureOpenRound, currentRound, parseStandings, type RoundRow } from "./rounds.ts";

export type GameRow = typeof games.$inferSelect;

export interface CastResult {
  unspentPoints: number;
}

export interface RoundState {
  round: {
    id: string;
    status: "open" | "picking";
    openedAt: string; // ISO — cutoff for "recently added" ordering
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
      status: game.status as GameStatus,
      pitch: game.pitch,
      trailerYoutubeId: game.trailerYoutubeId,
      createdAt: game.createdAt.toISOString(),
      rawgSlug: game.rawgSlug,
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
        openedAt: current.openedAt.toISOString(),
        unspentPoints,
        standings: parseStandings(current.standingsJson),
      },
      ranked,
    };
  }
  return {
    round: { id: current.id, status: "open", openedAt: current.openedAt.toISOString(), unspentPoints },
    ranked,
  };
}

function roundOpenCondition(roundId: string) {
  return sql`EXISTS (SELECT 1 FROM rounds WHERE id = ${roundId} AND status = 'open') AND NOT EXISTS (SELECT 1 FROM rounds WHERE status = 'picking')`;
}

async function validateCastState(
  db: DB,
  userId: string,
  gameId: string,
  points: number,
): Promise<RoundRow> {
  const game = await db.select().from(games).where(eq(games.id, gameId)).get();
  if (!game) throw new Error("Game not found.");
  const picking = await db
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
  const round = await ensureOpenRound(db);
  const activeCasts = await db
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
  return round;
}

export async function castPointsFor(
  db: DB,
  userId: string,
  gameId: string,
  points: number,
): Promise<CastResult> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const round = await validateCastState(db, userId, gameId, points);
    const castId = newId();
    const now = new Date();
    const inserted = await db.all<{ id: string }>(sql`
      INSERT INTO casts (id, user_id, game_id, round_id, points, carried, status, cast_at)
      SELECT ${castId}, ${userId}, ${gameId}, ${round.id}, ${points}, 0, 'active', ${now.getTime()}
      WHERE EXISTS (SELECT 1 FROM rounds WHERE id = ${round.id} AND status = 'open')
        AND EXISTS (SELECT 1 FROM games WHERE id = ${gameId} AND status = 'backlog')
        AND (
          SELECT COALESCE(SUM(points), 0) FROM casts
          WHERE user_id = ${userId} AND round_id = ${round.id} AND status = 'active' AND carried = 0
        ) + ${points} <= ${BUDGET_PER_ROUND}
        AND (
          SELECT COALESCE(SUM(points), 0) FROM casts
          WHERE user_id = ${userId} AND game_id = ${gameId} AND status = 'active'
        ) + ${points} <= ${PER_GAME_CAP}
      RETURNING id
    `);
    if (inserted.length > 0) {
      const updatedCasts = await db
        .select()
        .from(casts)
        .where(eq(casts.status, "active"))
        .all();
      return { unspentPoints: unspentBudget(userId, updatedCasts, round.id) };
    }
    // Zero rows means a concurrent writer changed the round/game/budget/cap;
    // loop to re-read state and surface the same error the old transaction
    // would have thrown.
  }
  throw new Error("Could not cast points. Try again.");
}

export async function revokePointsFor(
  db: DB,
  userId: string,
  castId: string,
): Promise<CastResult> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const picking = await db
      .select()
      .from(rounds)
      .where(eq(rounds.status, "picking"))
      .get();
    if (picking) {
      throw new Error("Voting is closed while the group picks the next game.");
    }
    const cast = await db.select().from(casts).where(eq(casts.id, castId)).get();
    if (!cast || cast.userId !== userId) throw new Error("Cast not found.");
    if (cast.status !== "active") {
      throw new Error("That cast can no longer be revoked.");
    }
    const round = await db
      .select()
      .from(rounds)
      .where(eq(rounds.status, "open"))
      .orderBy(desc(rounds.openedAt))
      .get();
    if (!round) throw new Error("Voting is not open right now.");

    const revoked = await db
      .update(casts)
      .set({ status: "revoked", revokedAt: new Date() })
      .where(
        and(
          eq(casts.id, castId),
          eq(casts.userId, userId),
          eq(casts.status, "active"),
          roundOpenCondition(round.id),
        ),
      )
      .returning({
        id: casts.id,
        points: casts.points,
        carried: casts.carried,
      });
    if (revoked.length === 0) continue;

    const activeCasts = await db
      .select()
      .from(casts)
      .where(eq(casts.status, "active"))
      .all();
    return { unspentPoints: unspentBudget(userId, activeCasts, round.id) };
  }
  throw new Error("Could not revoke that cast. Try again.");
}

export async function uncastPointFor(
  db: DB,
  userId: string,
  gameId: string,
): Promise<CastResult> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const picking = await db
      .select()
      .from(rounds)
      .where(eq(rounds.status, "picking"))
      .get();
    if (picking) {
      throw new Error("Voting is closed while the group picks the next game.");
    }
    const game = await db.select().from(games).where(eq(games.id, gameId)).get();
    if (!game) throw new Error("Game not found.");
    if (game.status !== "backlog") {
      throw new Error("Only backlog games can receive points.");
    }
    const round = await db
      .select()
      .from(rounds)
      .where(eq(rounds.status, "open"))
      .orderBy(desc(rounds.openedAt))
      .get();
    if (!round) throw new Error("Voting is not open right now.");

    const mine = await db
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

    const guard = and(
      eq(casts.id, target.id),
      eq(casts.userId, userId),
      eq(casts.status, "active"),
      eq(casts.roundId, round.id),
      roundOpenCondition(round.id),
    );
    const updated =
      target.points > 1
        ? await db
            .update(casts)
            .set({ points: target.points - 1 })
            .where(and(guard, eq(casts.points, target.points)))
            .returning({
              id: casts.id,
              points: casts.points,
              carried: casts.carried,
            })
        : await db
            .update(casts)
            .set({ status: "revoked", revokedAt: new Date() })
            .where(and(guard, eq(casts.points, 1)))
            .returning({
              id: casts.id,
              points: casts.points,
              carried: casts.carried,
            });
    if (updated.length === 0) continue;

    const activeCasts = await db
      .select()
      .from(casts)
      .where(eq(casts.status, "active"))
      .all();
    return { unspentPoints: unspentBudget(userId, activeCasts, round.id) };
  }
  throw new Error("Could not remove that point. Try again.");
}

export async function flagGameFor(
  db: DB,
  userId: string,
  gameId: string,
): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const now = new Date();
    const inserted = await db.all<{ game_id: string }>(sql`
      INSERT INTO vetoes (game_id, user_id, created_at)
      SELECT ${gameId}, ${userId}, ${now.getTime()}
      WHERE EXISTS (SELECT 1 FROM games WHERE id = ${gameId} AND status = 'backlog')
        AND NOT EXISTS (
          SELECT 1 FROM vetoes WHERE game_id = ${gameId} AND user_id = ${userId}
        )
        AND (
          SELECT COUNT(*) FROM vetoes WHERE user_id = ${userId}
        ) < ${NOPE_LIMIT}
      RETURNING game_id
    `);
    if (inserted.length > 0) return;

    const game = await db.select().from(games).where(eq(games.id, gameId)).get();
    if (!game) throw new Error("Game not found.");
    if (game.status !== "backlog") {
      throw new Error("Only backlog games can be flagged.");
    }
    const existing = await db
      .select()
      .from(vetoes)
      .where(and(eq(vetoes.gameId, gameId), eq(vetoes.userId, userId)))
      .get();
    const myFlags = await db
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
  }
  throw new Error("Could not flag that game. Try again.");
}

export async function unflagGameFor(
  db: DB,
  userId: string,
  gameId: string,
): Promise<void> {
  const game = await db.select().from(games).where(eq(games.id, gameId)).get();
  if (!game) throw new Error("Game not found.");
  if (game.status !== "backlog") {
    throw new Error("Only backlog games can be flagged.");
  }
  await db
    .delete(vetoes)
    .where(and(eq(vetoes.gameId, gameId), eq(vetoes.userId, userId)))
    .run();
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

  const round = (await currentRound(db)) ?? (await ensureOpenRound(db));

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

  const cards = deckGames.map((game) => {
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
  // Same canonical order as the vote page: fresh additions first, then the
  // older backlog by score.
  return votingTiersOrdered(splitVotingTiers(cards, round.openedAt.getTime()));
}

export async function recordSwipeFor(
  db: DB,
  userId: string,
  gameId: string,
  liked: boolean,
): Promise<void> {
  const game = await db.select().from(games).where(eq(games.id, gameId)).get();
  if (!game) throw new Error("Game not found.");
  if (game.status !== "backlog") {
    throw new Error("Only backlog games can be swiped.");
  }
  await db
    .insert(swipes)
    .values({ gameId, userId, liked, createdAt: new Date() })
    .onConflictDoUpdate({
      target: [swipes.gameId, swipes.userId],
      set: { liked },
    })
    .run();
}

export async function resetMySwipesFor(db: DB, userId: string): Promise<void> {
  await db.delete(swipes).where(eq(swipes.userId, userId)).run();
}

