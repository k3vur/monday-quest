import {
  HEAT_DIVISOR,
  LOVE_LIMIT,
  LOVE_WEIGHT,
  NOPE_BLOCK_THRESHOLD,
  NOPE_LIMIT,
} from "../../lib/config.ts";
import type { GameStatus } from "../../lib/types.ts";

export type RoundStatus = "open" | "picking" | "done";
export type VoteLevel = "ok" | "love";

export interface VoteLike {
  userId: string;
  gameId: string;
  roundId: string;
  level: VoteLevel;
}

export interface VoteStats {
  loves: number;
  oks: number;
}

export interface StandingEntry {
  gameId: string;
  score: number;
  flagCount: number;
  loves: number;
  oks: number;
  heat: number;
}

export interface StandingCandidate extends StandingEntry {
  createdAt: Date;
}

export interface FlagLike {
  gameId: string;
  userId: string;
}

export function lovesLeft(
  userId: string,
  votes: readonly VoteLike[],
  roundId: string,
): number {
  const loves = votes.filter(
    (vote) =>
      vote.userId === userId &&
      vote.roundId === roundId &&
      vote.level === "love",
  ).length;
  return Math.max(0, LOVE_LIMIT - loves);
}

export function voteStats(
  gameId: string,
  votes: readonly VoteLike[],
): VoteStats {
  let loves = 0;
  let oks = 0;
  for (const vote of votes) {
    if (vote.gameId !== gameId) continue;
    if (vote.level === "love") loves += 1;
    else oks += 1;
  }
  return { loves, oks };
}

export function voteScore(stats: VoteStats, heat: number): number {
  return LOVE_WEIGHT * stats.loves + stats.oks + heat;
}

export interface VoteCheckInput {
  userId: string;
  gameId: string;
  level: VoteLevel;
  gameStatus: GameStatus;
  roundStatus: RoundStatus;
  roundId: string;
  votes: readonly VoteLike[];
}

export function voteValidationError(input: VoteCheckInput): string | null {
  if (input.gameStatus !== "backlog") {
    return "Only backlog games can be voted on.";
  }
  if (input.roundStatus === "picking") {
    return "Voting is closed while the group picks the next game.";
  }
  if (input.roundStatus !== "open") {
    return "Voting is not open right now.";
  }
  if (input.level === "love") {
    const mine = input.votes.find(
      (vote) =>
        vote.userId === input.userId &&
        vote.gameId === input.gameId &&
        vote.roundId === input.roundId,
    );
    const alreadyLove = mine?.level === "love";
    if (!alreadyLove && lovesLeft(input.userId, input.votes, input.roundId) < 1) {
      return `You can love at most ${LOVE_LIMIT} games per round.`;
    }
  }
  return null;
}

export function nextHeat(frozenScore: number): number {
  return Math.floor(frozenScore / HEAT_DIVISOR);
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

export interface FlagCheckInput {
  gameStatus: GameStatus;
  alreadyFlagged: boolean;
  memberFlagCount: number;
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
      loves: candidate.loves,
      oks: candidate.oks,
      heat: candidate.heat,
    }));
}

export function preSelectGameId(
  standings: readonly StandingEntry[],
): string | null {
  const eligible = standings.find((entry) => isEligible(entry.flagCount));
  return eligible ? eligible.gameId : null;
}
