import {
  BUDGET_PER_ROUND,
  CARRYOVER_DIVISOR,
  NOPE_BLOCK_THRESHOLD,
  NOPE_LIMIT,
  PER_GAME_CAP,
} from "../../lib/config.ts";
import type { GameStatus } from "../../lib/types.ts";

export type CastStatus = "active" | "revoked" | "consumed";
export type RoundStatus = "open" | "picking" | "done";

export interface CastLike {
  userId: string;
  gameId: string;
  roundId: string;
  points: number;
  carried: boolean;
  status: CastStatus;
}

export interface FlagLike {
  gameId: string;
  userId: string;
}

export interface StandingEntry {
  gameId: string;
  score: number;
  flagCount: number;
}

export interface StandingCandidate extends StandingEntry {
  createdAt: Date;
}

export interface CastCheckInput {
  userId: string;
  gameId: string;
  points: number;
  gameStatus: GameStatus;
  roundStatus: RoundStatus;
  roundId: string;
  casts: readonly CastLike[];
}

export interface FlagCheckInput {
  gameStatus: GameStatus;
  alreadyFlagged: boolean;
  memberFlagCount: number;
}

export function unspentBudget(
  userId: string,
  casts: readonly CastLike[],
  roundId: string,
): number {
  const spent = casts
    .filter(
      (cast) =>
        cast.userId === userId &&
        cast.roundId === roundId &&
        cast.status === "active" &&
        !cast.carried,
    )
    .reduce((total, cast) => total + cast.points, 0);
  return BUDGET_PER_ROUND - spent;
}

export function score(gameId: string, casts: readonly CastLike[]): number {
  return casts
    .filter((cast) => cast.gameId === gameId && cast.status === "active")
    .reduce((total, cast) => total + cast.points, 0);
}

export function activePointsForMemberOnGame(
  userId: string,
  gameId: string,
  casts: readonly CastLike[],
): number {
  return casts
    .filter(
      (cast) =>
        cast.userId === userId &&
        cast.gameId === gameId &&
        cast.status === "active",
    )
    .reduce((total, cast) => total + cast.points, 0);
}

export function castValidationError(input: CastCheckInput): string | null {
  if (input.gameStatus !== "backlog") {
    return "Only backlog games can receive points.";
  }
  if (input.roundStatus === "picking") {
    return "Voting is closed while the group picks the next game.";
  }
  if (input.roundStatus !== "open") {
    return "Voting is not open right now.";
  }
  if (!Number.isInteger(input.points) || input.points < 1) {
    return "Cast at least 1 point.";
  }
  const current = activePointsForMemberOnGame(
    input.userId,
    input.gameId,
    input.casts,
  );
  if (current + input.points > PER_GAME_CAP) {
    return `You can put at most ${PER_GAME_CAP} points on a game.`;
  }
  const unspent = unspentBudget(input.userId, input.casts, input.roundId);
  if (input.points > unspent) {
    return `You only have ${unspent} points left this round.`;
  }
  return null;
}

export function isBlocked(flagCount: number): boolean {
  return flagCount >= NOPE_BLOCK_THRESHOLD;
}

export function isEligible(flagCount: number): boolean {
  return !isBlocked(flagCount);
}

export function memberFlagCount(
  userId: string,
  flags: readonly FlagLike[],
): number {
  return flags.filter((flag) => flag.userId === userId).length;
}

export function flagLimitReached(activeFlags: number): boolean {
  return activeFlags >= NOPE_LIMIT;
}

export function flagValidationError(input: FlagCheckInput): string | null {
  if (input.gameStatus !== "backlog") {
    return "Only backlog games can be flagged.";
  }
  if (input.alreadyFlagged) return null;
  if (flagLimitReached(input.memberFlagCount)) {
    return `You can flag at most ${NOPE_LIMIT} games at a time.`;
  }
  return null;
}

export function halvePoints(points: number): number {
  return Math.floor(points / CARRYOVER_DIVISOR);
}

export function carryoverPoints(points: number): number | null {
  const halved = halvePoints(points);
  return halved > 0 ? halved : null;
}

export function buildStandings(
  candidates: readonly StandingCandidate[],
): StandingEntry[] {
  return [...candidates]
    .sort(
      (a, b) =>
        b.score - a.score || a.createdAt.getTime() - b.createdAt.getTime(),
    )
    .map((candidate) => ({
      gameId: candidate.gameId,
      score: candidate.score,
      flagCount: candidate.flagCount,
    }));
}

export function preSelectGameId(
  standings: readonly StandingEntry[],
): string | null {
  const eligible = standings.find((entry) => isEligible(entry.flagCount));
  return eligible ? eligible.gameId : null;
}
