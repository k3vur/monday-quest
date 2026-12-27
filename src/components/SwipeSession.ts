import type { GameSummary, SwipeCard } from "../lib/types";

export const SWIPE_THRESHOLD = 100;

export type SwipePhase = "swiping" | "review" | "empty-deck" | "empty-backlog";

export interface SwipeSessionState {
  phase: SwipePhase;
  queue: SwipeCard[];
  index: number;
  liked: SwipeCard[];
}

export type SwipeSessionAction =
  | { type: "swipe"; liked: boolean }
  | { type: "finish" }
  | { type: "restart"; deck: SwipeCard[]; backlogCount: number };

export interface SwipeProgress {
  position: number;
  total: number;
}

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
  return { phase, queue: deck, index: 0, liked: [] };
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
      const liked = action.liked ? [...state.liked, current] : state.liked;
      const index = state.index + 1;
      const phase: SwipePhase = index >= state.queue.length ? "review" : "swiping";
      return { ...state, liked, index, phase };
    }
    case "finish": {
      if (state.phase !== "swiping") return state;
      return { ...state, phase: "review" };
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

export function mergeLikedCards(
  liked: readonly SwipeCard[],
  ranked: readonly GameSummary[],
): SwipeCard[] {
  if (ranked.length === 0) return [...liked];
  const freshById = new Map(ranked.map((game) => [game.id, game]));
  return liked.map((card) => {
    const fresh = freshById.get(card.id);
    return fresh ? { ...card, ...fresh } : card;
  });
}
