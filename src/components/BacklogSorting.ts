import type { GameSummary } from "../lib/types";

function createdAtMs(
  createdAtById: Readonly<Record<string, string>>,
  id: string,
): number {
  const iso = createdAtById[id];
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

// Ranking by score desc, ties by earlier addition — the standings rule. The
// display order of the vote/scoreboard pages is VotingOrder's two-tier split;
// this only assigns rank numbers.
export function scoreRanks(
  games: readonly GameSummary[],
  createdAtById: Readonly<Record<string, string>>,
): Record<string, number> {
  const ranks: Record<string, number> = {};
  const ordered = [...games].sort(
    (a, b) =>
      b.score - a.score ||
      createdAtMs(createdAtById, a.id) - createdAtMs(createdAtById, b.id) ||
      a.id.localeCompare(b.id),
  );
  ordered.forEach((game, index) => {
    ranks[game.id] = index + 1;
  });
  return ranks;
}

export function formatAddedDate(iso: string | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}
