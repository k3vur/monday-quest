export interface FinishedGameStatsInput {
  startedAt: string | null;
  finishedAt: string | null;
  ratingAverage: number;
  ratingCount: number;
}

export interface FinishedStats {
  finishedCount: number;
  averageRating: number | null;
  ratingCount: number;
  playingDays: number;
  playingDaysGames: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function computePlayingDays(
  startedAt: string | null,
  finishedAt: string | null,
): number | null {
  if (!startedAt || !finishedAt) return null;
  const start = Date.parse(startedAt);
  const end = Date.parse(finishedAt);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return Math.max(0, Math.round((end - start) / DAY_MS));
}

export function computeFinishedStats(
  games: readonly FinishedGameStatsInput[],
): FinishedStats {
  let ratingTotal = 0;
  let ratingCount = 0;
  let playingDays = 0;
  let playingDaysGames = 0;

  for (const game of games) {
    if (game.ratingCount > 0) {
      ratingTotal += game.ratingAverage * game.ratingCount;
      ratingCount += game.ratingCount;
    }
    const days = computePlayingDays(game.startedAt, game.finishedAt);
    if (days !== null) {
      playingDays += days;
      playingDaysGames += 1;
    }
  }

  const averageRating =
    ratingCount === 0 ? null : Math.round((ratingTotal / ratingCount) * 100) / 100;

  return {
    finishedCount: games.length,
    averageRating,
    ratingCount,
    playingDays,
    playingDaysGames,
  };
}

export function formatAverageRating(average: number | null): string {
  if (average === null) return "—";
  return average.toFixed(1);
}

export function formatDaysCount(days: number): string {
  if (days <= 0) return "Less than a day";
  if (days === 1) return "1 day";
  return `${days} days`;
}

export function formatPlayingDays(days: number, gameCount: number): string {
  const gameLabel = gameCount === 1 ? "1 game" : `${gameCount} games`;
  return `${formatDaysCount(days)} across ${gameLabel}`;
}

export function formatIsoDate(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

export function formatPlayedRange(
  startedAt: string | null,
  finishedAt: string | null,
): string {
  const start = formatIsoDate(startedAt);
  const end = formatIsoDate(finishedAt);
  if (start && end) return `Played ${start} → ${end}`;
  if (end) return `Finished ${end}`;
  if (start) return `Started ${start}`;
  return "No dates recorded";
}
