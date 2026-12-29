import { and, asc, desc, eq, sql } from "drizzle-orm";
import { LOVE_LIMIT, NOPE_LIMIT } from "../../lib/config.ts";
import { newId } from "../../lib/ids.ts";
import type { GameStatus, GameSummary, SwipeCard } from "../../lib/types.ts";
import { splitVotingTiers, votingTiersOrdered } from "../../components/VotingOrder.ts";
import type { DB } from "../db/client.ts";
import { games, rounds, screenshots, swipes, vetoes, votes } from "../db/schema.ts";
import {
  flagValidationError,
  isBlocked,
  lovesLeft,
  memberFlagCount,
  voteScore,
  voteStats,
  voteValidationError,
  type StandingEntry,
  type VoteLevel,
} from "./engine.ts";
import { ensureOpenRound, currentRound, parseStandings } from "./rounds.ts";

export type GameRow = typeof games.$inferSelect;

export interface SetVoteResult {
  lovesLeft: number;
}

export interface RoundState {
  round: {
    id: string;
    status: "open" | "picking";
    openedAt: string; // ISO — cutoff for "recently added" ordering
    lovesLeft: number;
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
  roundId: string,
): Promise<GameSummary[]> {
  if (gameRows.length === 0) return [];
  const roundVotes = await db
    .select()
    .from(votes)
    .where(eq(votes.roundId, roundId))
    .all();
  const allVetoes = await db.select().from(vetoes).all();
  const allScreenshots = await db
    .select()
    .from(screenshots)
    .orderBy(asc(screenshots.createdAt), asc(screenshots.id))
    .all();

  return gameRows.map((game) => {
    const stats = voteStats(game.id, roundVotes);
    const myVote =
      roundVotes.find(
        (vote) => vote.userId === userId && vote.gameId === game.id,
      )?.level ?? null;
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
      score: voteScore(stats, game.heat),
      loves: stats.loves,
      oks: stats.oks,
      heat: game.heat,
      myVote,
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
  const roundVotes = await db
    .select()
    .from(votes)
    .where(eq(votes.roundId, current.id))
    .all();
  const lovesLeftForUser = lovesLeft(userId, roundVotes, current.id);

  const backlogGames = await db
    .select()
    .from(games)
    .where(eq(games.status, "backlog"))
    .all();
  const createdAtById = new Map(
    backlogGames.map((game) => [game.id, game.createdAt.getTime()]),
  );
  const ranked = (await buildSummaries(db, userId, backlogGames, current.id)).sort(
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
        lovesLeft: lovesLeftForUser,
        standings: parseStandings(current.standingsJson),
      },
      ranked,
    };
  }
  return {
    round: { id: current.id, status: "open", openedAt: current.openedAt.toISOString(), lovesLeft: lovesLeftForUser },
    ranked,
  };
}

function roundOpenCondition(roundId: string) {
  return sql`EXISTS (SELECT 1 FROM rounds WHERE id = ${roundId} AND status = 'open') AND NOT EXISTS (SELECT 1 FROM rounds WHERE status = 'picking')`;
}

function loveLimitCondition(userId: string, roundId: string) {
  return sql`(SELECT COUNT(*) FROM votes WHERE user_id = ${userId} AND round_id = ${roundId} AND level = 'love') + 1 <= ${LOVE_LIMIT}`;
}

async function currentLovesLeft(
  db: DB,
  userId: string,
  roundId: string,
): Promise<number> {
  const roundVotes = await db
    .select()
    .from(votes)
    .where(eq(votes.roundId, roundId))
    .all();
  return lovesLeft(userId, roundVotes, roundId);
}

export async function setVoteFor(
  db: DB,
  userId: string,
  gameId: string,
  level: VoteLevel | "none",
): Promise<SetVoteResult> {
  for (let attempt = 0; attempt < 5; attempt++) {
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
      throw new Error("Only backlog games can be voted on.");
    }
    const round = await ensureOpenRound(db);
    const existing = await db
      .select()
      .from(votes)
      .where(
        and(
          eq(votes.userId, userId),
          eq(votes.gameId, gameId),
          eq(votes.roundId, round.id),
        ),
      )
      .get();

    if (level === "none") {
      if (!existing) {
        return { lovesLeft: await currentLovesLeft(db, userId, round.id) };
      }
      const deleted = await db
        .delete(votes)
        .where(and(eq(votes.id, existing.id), roundOpenCondition(round.id)))
        .returning({ id: votes.id });
      if (deleted.length === 0) continue;
      return { lovesLeft: await currentLovesLeft(db, userId, round.id) };
    }

    if (existing && existing.level === level) {
      return { lovesLeft: await currentLovesLeft(db, userId, round.id) };
    }

    const roundVotes = await db
      .select()
      .from(votes)
      .where(eq(votes.roundId, round.id))
      .all();
    const error = voteValidationError({
      userId,
      gameId,
      level,
      gameStatus: game.status,
      roundStatus: round.status,
      roundId: round.id,
      votes: roundVotes,
    });
    if (error) throw new Error(error);

    if (!existing) {
      const voteId = newId();
      const now = new Date();
      // ON CONFLICT DO NOTHING: a concurrent writer may have landed my row
      // between the read and this insert — zero rows then re-enter the loop
      // and take the update path against the fresh row.
      const inserted = await db.all<{ id: string }>(sql`
        INSERT INTO votes (id, user_id, game_id, round_id, level, cast_at)
        SELECT ${voteId}, ${userId}, ${gameId}, ${round.id}, ${level}, ${now.getTime()}
        WHERE EXISTS (SELECT 1 FROM rounds WHERE id = ${round.id} AND status = 'open')
          AND NOT EXISTS (SELECT 1 FROM rounds WHERE status = 'picking')
          AND EXISTS (SELECT 1 FROM games WHERE id = ${gameId} AND status = 'backlog')
          AND ${
            level === "love"
              ? loveLimitCondition(userId, round.id)
              : sql`1 = 1`
          }
        ON CONFLICT(user_id, game_id, round_id) DO NOTHING
        RETURNING id
      `);
      if (inserted.length === 0) continue;
    } else {
      const updated = await db
        .update(votes)
        .set({ level })
        .where(
          and(
            eq(votes.id, existing.id),
            roundOpenCondition(round.id),
            level === "love" && existing.level !== "love"
              ? loveLimitCondition(userId, round.id)
              : sql`1 = 1`,
          ),
        )
        .returning({ id: votes.id });
      if (updated.length === 0) continue;
    }
    return { lovesLeft: await currentLovesLeft(db, userId, round.id) };
  }
  throw new Error("Could not save that vote. Try again.");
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
    (await buildSummaries(db, userId, deckGames, round.id)).map((summary) => [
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
