import { NOPE_BLOCK_THRESHOLD } from "../lib/config";
import type { StandingEntry } from "../server/voting/engine";

export function preselectedPickId(
  standings: readonly StandingEntry[],
  backlogIds: ReadonlySet<string>,
): string | null {
  for (const entry of standings) {
    if (backlogIds.has(entry.gameId) && entry.flagCount < NOPE_BLOCK_THRESHOLD) {
      return entry.gameId;
    }
  }
  return null;
}
