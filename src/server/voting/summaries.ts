import { asc, eq } from "drizzle-orm";
import type { GameStatus, GameSummary } from "../../lib/types";
import type { DB } from "../db/client.ts";
import { games, screenshots, vetoes, votes } from "../db/schema.ts";
import { isBlocked, voteScore, voteStats } from "./engine.ts";

export type GameRow = typeof games.$inferSelect;

export function mediaUrl(gameId: string, filename: string): string {
  return `/media/${gameId}/${filename}`;
}

export function mediaThumbUrl(gameId: string, filename: string): string {
  const thumb = filename.endsWith(".webp")
    ? `${filename.slice(0, -".webp".length)}_t.webp`
    : `${filename}_t.webp`;
  return `/media/${gameId}/${thumb}`;
}

// The one summary builder every surface reads from: votes scoped to the
// given round (null = no round exists yet), per-game loves/oks/heat, my
// vote, and the score as LOVE_WEIGHT*loves + oks + heat.
export async function buildVoteSummaries(
  db: DB,
  userId: string,
  gameRows: readonly GameRow[],
  roundId: string | null,
): Promise<GameSummary[]> {
  if (gameRows.length === 0) return [];
  const roundVotes = roundId
    ? await db.select().from(votes).where(eq(votes.roundId, roundId)).all()
    : [];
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
