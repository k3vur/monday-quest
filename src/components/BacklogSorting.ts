import type { GameSummary } from "../lib/types";

export type BacklogSort = "score" | "recent";

function createdAtMs(
  createdAtById: Readonly<Record<string, string>>,
  id: string,
): number {
  const iso = createdAtById[id];
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

export function sortBacklogGames(
  games: readonly GameSummary[],
  createdAtById: Readonly<Record<string, string>>,
  sort: BacklogSort,
): GameSummary[] {
  const copy = [...games];
  if (sort === "recent") {
    return copy.sort(
      (a, b) =>
        createdAtMs(createdAtById, b.id) - createdAtMs(createdAtById, a.id) ||
        b.score - a.score ||
        a.title.localeCompare(b.title) ||
        a.id.localeCompare(b.id),
    );
  }
  return copy.sort(
    (a, b) =>
      b.score - a.score ||
      createdAtMs(createdAtById, a.id) - createdAtMs(createdAtById, b.id) ||
      a.id.localeCompare(b.id),
  );
}

export function scoreRanks(
  games: readonly GameSummary[],
  createdAtById: Readonly<Record<string, string>>,
): Record<string, number> {
  const ranks: Record<string, number> = {};
  sortBacklogGames(games, createdAtById, "score").forEach((game, index) => {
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
