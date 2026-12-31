import { describe, expect, it } from "vitest";
import { NOPE_LIMIT } from "../../src/lib/config";
import {
  createSwipeSession,
  currentSwipeCard,
  decisionBlocked,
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
  it("starts at the first card with zeroed counts", () => {
    const state = createSwipeSession(deckOf("a", "b", "c"), 3);
    expect(state.phase).toBe("swiping");
    expect(state.index).toBe(0);
    expect(state.counts).toEqual({ liked: 0, loved: 0, noped: 0, passed: 0 });
    expect(currentSwipeCard(state)?.id).toBe("a");
    expect(swipeProgress(state)).toEqual({ position: 1, total: 3 });
  });

  it("increments the counter matching each decision and advances", () => {
    const start = createSwipeSession(deckOf("a", "b", "c", "d"), 4);

    const afterLike = swipeSessionReducer(start, { type: "swipe", decision: "like" });
    expect(afterLike.counts).toEqual({ liked: 1, loved: 0, noped: 0, passed: 0 });
    expect(afterLike.phase).toBe("swiping");
    expect(currentSwipeCard(afterLike)?.id).toBe("b");

    const afterLove = swipeSessionReducer(afterLike, { type: "swipe", decision: "love" });
    expect(afterLove.counts).toEqual({ liked: 1, loved: 1, noped: 0, passed: 0 });
    expect(currentSwipeCard(afterLove)?.id).toBe("c");

    const afterNope = swipeSessionReducer(afterLove, { type: "swipe", decision: "nope" });
    expect(afterNope.counts).toEqual({ liked: 1, loved: 1, noped: 1, passed: 0 });
    expect(currentSwipeCard(afterNope)?.id).toBe("d");

    const afterPass = swipeSessionReducer(afterNope, { type: "swipe", decision: "pass" });
    expect(afterPass.counts).toEqual({ liked: 1, loved: 1, noped: 1, passed: 1 });
    expect(afterPass.phase).toBe("done");
    expect(currentSwipeCard(afterPass)).toBeNull();
    expect(swipeProgress(afterPass)).toEqual({ position: 4, total: 4 });
  });

  it("moves to done when the last card is decided", () => {
    const start = createSwipeSession(deckOf("only"), 1);
    const next = swipeSessionReducer(start, { type: "swipe", decision: "pass" });
    expect(next.phase).toBe("done");
    expect(next.counts.passed).toBe(1);
    expect(next.index).toBe(1);
  });

  it("moves to done early on Done and freezes the session", () => {
    const start = createSwipeSession(deckOf("a", "b", "c"), 3);
    const liked = swipeSessionReducer(start, { type: "swipe", decision: "like" });
    const done = swipeSessionReducer(liked, { type: "finish" });
    expect(done.phase).toBe("done");
    expect(done.counts.liked).toBe(1);
    expect(done.queue.map((c) => c.id)).toEqual(["a", "b", "c"]);
    expect(done.index).toBe(1);
    expect(currentSwipeCard(done)).toBeNull();
    expect(swipeSessionReducer(done, { type: "swipe", decision: "like" })).toBe(done);
    expect(swipeSessionReducer(done, { type: "finish" })).toBe(done);
  });

  it("enters done on Done immediately with no decisions", () => {
    const start = createSwipeSession(deckOf("a", "b"), 2);
    const done = swipeSessionReducer(start, { type: "finish" });
    expect(done.phase).toBe("done");
    expect(done.counts).toEqual({ liked: 0, loved: 0, noped: 0, passed: 0 });
    expect(done.index).toBe(0);
  });

  it("restarts from the top with reset counts", () => {
    const start = createSwipeSession(deckOf("a", "b"), 2);
    const first = swipeSessionReducer(start, { type: "swipe", decision: "love" });
    const second = swipeSessionReducer(first, { type: "swipe", decision: "nope" });
    expect(second.phase).toBe("done");
    const fresh = swipeSessionReducer(second, {
      type: "restart",
      deck: deckOf("b", "a"),
      backlogCount: 2,
    });
    expect(fresh.phase).toBe("swiping");
    expect(fresh.index).toBe(0);
    expect(fresh.counts).toEqual({ liked: 0, loved: 0, noped: 0, passed: 0 });
    expect(fresh.queue.map((c) => c.id)).toEqual(["b", "a"]);
    expect(currentSwipeCard(fresh)?.id).toBe("b");
    const reDecided = swipeSessionReducer(fresh, { type: "swipe", decision: "pass" });
    expect(reDecided.index).toBe(1);
    expect(reDecided.counts.passed).toBe(1);
    expect(currentSwipeCard(reDecided)?.id).toBe("a");
  });

  it("reports an empty deck when the backlog still has games", () => {
    const state = createSwipeSession([], 4);
    expect(state.phase).toBe("empty-deck");
    expect(currentSwipeCard(state)).toBeNull();
    expect(swipeProgress(state)).toEqual({ position: 0, total: 0 });
    expect(swipeSessionReducer(state, { type: "swipe", decision: "like" })).toBe(state);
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
});

describe("decisionBlocked", () => {
  const card = (myVote: "ok" | "love" | null, myFlag: boolean) => ({ myVote, myFlag });

  it("blocks love when no loves are left and the game is not already my love", () => {
    expect(decisionBlocked("love", card(null, false), 0, 0)).toBe(true);
    expect(decisionBlocked("love", card("ok", false), 0, 0)).toBe(true);
  });

  it("allows love when loves remain or the game is already my love", () => {
    expect(decisionBlocked("love", card(null, false), 1, 0)).toBe(false);
    expect(decisionBlocked("love", card("love", false), 0, 0)).toBe(false);
  });

  it("blocks nope at the flag limit or when I already flagged the game", () => {
    expect(decisionBlocked("nope", card(null, false), 2, NOPE_LIMIT)).toBe(true);
    expect(decisionBlocked("nope", card(null, true), 2, 0)).toBe(true);
  });

  it("allows nope below the limit when not already flagged", () => {
    expect(decisionBlocked("nope", card(null, false), 2, NOPE_LIMIT - 1)).toBe(false);
  });

  it("never blocks like or pass", () => {
    expect(decisionBlocked("like", card("love", true), 0, NOPE_LIMIT)).toBe(false);
    expect(decisionBlocked("pass", card("love", true), 0, NOPE_LIMIT)).toBe(false);
  });
});
