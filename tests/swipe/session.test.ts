import { describe, expect, it } from "vitest";
import {
  createSwipeSession,
  currentSwipeCard,
  mergeLikedCards,
  swipeProgress,
  swipeSessionReducer,
} from "../../src/components/SwipeSession";
import type { GameSummary, SwipeCard } from "../../src/lib/types";

function summary(id: string, overrides: Partial<GameSummary> = {}): GameSummary {
  return {
    id,
    title: `Game ${id}`,
    status: "backlog",
    pitch: "",
    trailerYoutubeId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    rawgSlug: null,
    score: 0,
    loves: 0,
    oks: 0,
    heat: 0,
    myVote: null,
    myFlag: false,
    flagCount: 0,
    blocked: false,
    screenshotCount: 0,
    coverThumb: null,
    ...overrides,
  };
}

function card(id: string, overrides: Partial<SwipeCard> = {}): SwipeCard {
  return { ...summary(id), screenshots: [], ...overrides };
}

function deckOf(...ids: string[]): SwipeCard[] {
  return ids.map((id) => card(id));
}

describe("swipe session", () => {
  it("starts at the first card with an empty like list", () => {
    const state = createSwipeSession(deckOf("a", "b", "c"), 3);
    expect(state.phase).toBe("swiping");
    expect(state.index).toBe(0);
    expect(state.liked).toEqual([]);
    expect(currentSwipeCard(state)?.id).toBe("a");
    expect(swipeProgress(state)).toEqual({ position: 1, total: 3 });
  });

  it("advances through likes and passes, keeping only liked cards", () => {
    const start = createSwipeSession(deckOf("a", "b", "c"), 3);

    const afterLike = swipeSessionReducer(start, { type: "swipe", liked: true });
    expect(afterLike.phase).toBe("swiping");
    expect(afterLike.index).toBe(1);
    expect(afterLike.liked.map((c) => c.id)).toEqual(["a"]);
    expect(currentSwipeCard(afterLike)?.id).toBe("b");
    expect(swipeProgress(afterLike)).toEqual({ position: 2, total: 3 });

    const afterPass = swipeSessionReducer(afterLike, { type: "swipe", liked: false });
    expect(afterPass.phase).toBe("swiping");
    expect(afterPass.index).toBe(2);
    expect(afterPass.liked.map((c) => c.id)).toEqual(["a"]);
    expect(currentSwipeCard(afterPass)?.id).toBe("c");
    expect(swipeProgress(afterPass)).toEqual({ position: 3, total: 3 });

    const afterFinalLike = swipeSessionReducer(afterPass, {
      type: "swipe",
      liked: true,
    });
    expect(afterFinalLike.phase).toBe("review");
    expect(afterFinalLike.liked.map((c) => c.id)).toEqual(["a", "c"]);
    expect(currentSwipeCard(afterFinalLike)).toBeNull();
  });

  it("moves to review when the last card is swiped", () => {
    const start = createSwipeSession(deckOf("only"), 1);
    const next = swipeSessionReducer(start, { type: "swipe", liked: false });
    expect(next.phase).toBe("review");
    expect(next.liked).toEqual([]);
    expect(next.index).toBe(1);
  });

  it("enters review early on Done while keeping the unswiped queue", () => {
    const start = createSwipeSession(deckOf("a", "b", "c"), 3);
    const liked = swipeSessionReducer(start, { type: "swipe", liked: true });
    const done = swipeSessionReducer(liked, { type: "finish" });
    expect(done.phase).toBe("review");
    expect(done.liked.map((c) => c.id)).toEqual(["a"]);
    expect(done.queue.map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(done.index).toBe(1);
    expect(currentSwipeCard(done)).toBeNull();
    expect(swipeSessionReducer(done, { type: "swipe", liked: true })).toBe(done);
    expect(swipeSessionReducer(done, { type: "finish" })).toBe(done);
  });

  it("enters review on Done immediately with no likes", () => {
    const start = createSwipeSession(deckOf("a", "b"), 2);
    const done = swipeSessionReducer(start, { type: "finish" });
    expect(done.phase).toBe("review");
    expect(done.liked).toEqual([]);
    expect(done.index).toBe(0);
  });

  it("re-swipes from the top after restart", () => {
    const start = createSwipeSession(deckOf("a", "b"), 2);
    const first = swipeSessionReducer(start, { type: "swipe", liked: true });
    const second = swipeSessionReducer(first, { type: "swipe", liked: false });
    expect(second.phase).toBe("review");
    const fresh = swipeSessionReducer(second, {
      type: "restart",
      deck: deckOf("b", "a"),
      backlogCount: 2,
    });
    expect(fresh.phase).toBe("swiping");
    expect(fresh.index).toBe(0);
    expect(fresh.liked).toEqual([]);
    expect(fresh.queue.map((c) => c.id)).toEqual(["b", "a"]);
    expect(currentSwipeCard(fresh)?.id).toBe("b");
    const reSwiped = swipeSessionReducer(fresh, { type: "swipe", liked: false });
    expect(reSwiped.index).toBe(1);
    expect(reSwiped.liked).toEqual([]);
    expect(currentSwipeCard(reSwiped)?.id).toBe("a");
  });

  it("reports an empty deck when the backlog still has games", () => {
    const state = createSwipeSession([], 4);
    expect(state.phase).toBe("empty-deck");
    expect(currentSwipeCard(state)).toBeNull();
    expect(swipeProgress(state)).toEqual({ position: 0, total: 0 });
    expect(swipeSessionReducer(state, { type: "swipe", liked: true })).toBe(state);
  });

  it("reports an empty backlog when there are no backlog games", () => {
    expect(createSwipeSession([], 0).phase).toBe("empty-backlog");
  });

  it("restart after reset can land in either empty state", () => {
    const state = createSwipeSession(deckOf("a"), 1);
    expect(
      swipeSessionReducer(state, { type: "restart", deck: [], backlogCount: 0 }).phase,
    ).toBe("empty-backlog");
    expect(
      swipeSessionReducer(state, { type: "restart", deck: [], backlogCount: 1 }).phase,
    ).toBe("empty-deck");
  });

  it("merges fresh ranked summaries into liked cards for review", () => {
    const liked = [
      card("a", { myVote: null, score: 2 }),
      card("c", { myVote: null, score: 1 }),
    ];
    const ranked: GameSummary[] = [
      summary("a", { myVote: "love", score: 5 }),
      summary("b", { myVote: null, score: 0 }),
    ];
    const merged = mergeLikedCards(liked, ranked);
    expect(merged.map((c) => [c.id, c.myVote, c.score])).toEqual([
      ["a", "love", 5],
      ["c", null, 1],
    ]);
    expect(merged[0]?.screenshots).toEqual(liked[0]?.screenshots);
  });
});
