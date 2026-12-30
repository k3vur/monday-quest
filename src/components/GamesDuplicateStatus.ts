import type { GameStatus } from "../lib/types.ts";

// Why a RAWG search result cannot be picked, keyed by the status of the
// game already in the group library.
export function duplicateGameReason(status: GameStatus): string {
  switch (status) {
    case "backlog":
      return "Already in the backlog";
    case "playing":
      return "Currently playing";
    case "finished":
      return "Already finished";
  }
}
