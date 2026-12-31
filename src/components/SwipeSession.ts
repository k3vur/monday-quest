import { NOPE_LIMIT } from "../lib/config";
import type { SwipeCard, SwipeDecision } from "../lib/types";

export const SWIPE_THRESHOLD = 100;

export type SwipePhase = "swiping" | "done" | "empty-deck" | "empty-backlog";

export interface SwipeDecisionCounts {
  liked: number;
  loved: number;
  noped: number;
  passed: number;
}

export interface SwipeSessionState {
  phase: SwipePhase;
  queue: SwipeCard[];
  index: number;
  counts: SwipeDecisionCounts;
}

export type SwipeSessionAction =
  | { type: "swipe"; decision: SwipeDecision }
  | { type: "finish" }
  | { type: "restart"; deck: SwipeCard[]; backlogCount: number };

export interface SwipeProgress {
  position: number;
  total: number;
}

const ZERO_COUNTS: SwipeDecisionCounts = { liked: 0, loved: 0, noped: 0, passed: 0 };

const COUNT_KEY: Record<SwipeDecision, keyof SwipeDecisionCounts> = {
  like: "liked",
  love: "loved",
  nope: "noped",
  pass: "passed",
};

export function createSwipeSession(
  deck: SwipeCard[],
  backlogCount: number,
): SwipeSessionState {
  const phase: SwipePhase =
    deck.length > 0
      ? "swiping"
      : backlogCount > 0
        ? "empty-deck"
        : "empty-backlog";
  return { phase, queue: deck, index: 0, counts: { ...ZERO_COUNTS } };
}

export function swipeSessionReducer(
  state: SwipeSessionState,
  action: SwipeSessionAction,
): SwipeSessionState {
  switch (action.type) {
    case "swipe": {
      if (state.phase !== "swiping") return state;
      const current = state.queue[state.index];
      if (!current) return state;
      const key = COUNT_KEY[action.decision];
      const counts = { ...state.counts, [key]: state.counts[key] + 1 };
      const index = state.index + 1;
      const phase: SwipePhase = index >= state.queue.length ? "done" : "swiping";
      return { ...state, counts, index, phase };
    }
    case "finish": {
      if (state.phase !== "swiping") return state;
      return { ...state, phase: "done" };
    }
    case "restart":
      return createSwipeSession(action.deck, action.backlogCount);
  }
}

export function currentSwipeCard(state: SwipeSessionState): SwipeCard | null {
  if (state.phase !== "swiping") return null;
  return state.queue[state.index] ?? null;
}

export function swipeProgress(state: SwipeSessionState): SwipeProgress {
  const total = state.queue.length;
  if (total === 0) return { position: 0, total: 0 };
  return { position: Math.min(state.index + 1, total), total };
}

/**
 * Client-side gate shared by every input path (buttons, keyboard, drag):
 * love is blocked when no loves are left and the game is not already my
 * love; nope is blocked at the flag limit or when I already flagged the
 * game. Like and pass are always allowed. The server re-enforces all of
 * these — this only keeps every input path consistent with the buttons.
 */
export function decisionBlocked(
  decision: SwipeDecision,
  card: { myVote: "ok" | "love" | null; myFlag: boolean },
  lovesLeft: number,
  myFlags: number,
): boolean {
  if (decision === "love") return lovesLeft === 0 && card.myVote !== "love";
  if (decision === "nope") return card.myFlag || myFlags >= NOPE_LIMIT;
  return false;
}
