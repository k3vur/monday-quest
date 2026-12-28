import type { GameSummary } from "../lib/types";

// Canonical voting order, shared by the vote page, the scoreboard page, and
// the swipe deck: games added after the round opened (the current
// playthrough's fresh additions) come first, newest first; everything older
// follows by score, ties broken by earlier addition (the standings rule).

export interface VotingTiers<T extends GameSummary = GameSummary> {
  fresh: T[]; // added after the cutoff, newest first
  older: T[]; // added at/before the cutoff, score desc
}

function createdAtMs(game: GameSummary): number {
  const ms = Date.parse(game.createdAt);
  return Number.isNaN(ms) ? 0 : ms;
}

export function splitVotingTiers<T extends GameSummary>(
  games: readonly T[],
  cutoffMs: number,
): VotingTiers<T> {
  const fresh = games
    .filter((game) => createdAtMs(game) > cutoffMs)
    .sort(
      (a, b) =>
        createdAtMs(b) - createdAtMs(a) ||
        b.score - a.score ||
        a.title.localeCompare(b.title),
    );
  const older = games
    .filter((game) => createdAtMs(game) <= cutoffMs)
    .sort(
      (a, b) =>
        b.score - a.score ||
        createdAtMs(a) - createdAtMs(b) ||
        a.id.localeCompare(b.id),
    );
  return { fresh, older };
}

export function votingTiersOrdered<T extends GameSummary>(tiers: VotingTiers<T>): T[] {
  return [...tiers.fresh, ...tiers.older];
}
