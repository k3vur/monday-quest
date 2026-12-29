import type { GameSummary } from "../lib/types";

// True when the ranked backlog has games but nobody has voted this round.
// Heat alone (a fresh round right after a pick confirm) must not count as
// voting — the "Nobody has voted yet" hint still applies.
export function hasNoVotes(ranked: readonly GameSummary[]): boolean {
  return (
    ranked.length > 0 && ranked.every((game) => game.loves + game.oks === 0)
  );
}
