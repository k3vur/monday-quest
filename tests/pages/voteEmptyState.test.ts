import { describe, expect, it } from "vitest";
import { hasNoVotes } from "../../src/components/VoteEmptyState";
import type { GameSummary } from "../../src/lib/types";

function summary(overrides: Partial<GameSummary>): GameSummary {
  return {
    id: "g1",
    title: "Alpha",
    status: "backlog",
    pitch: "",
    trailerYoutubeId: null,
    createdAt: "2026-01-10T12:00:00.000Z",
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

describe("hasNoVotes", () => {
  it("is true when every game carries only heat — a fresh round after a pick", () => {
    expect(
      hasNoVotes([
        summary({ score: 2, heat: 2 }),
        summary({ id: "g2", score: 1, heat: 1 }),
      ]),
    ).toBe(true);
  });

  it("is false once anyone has voted", () => {
    expect(
      hasNoVotes([
        summary({ score: 2, heat: 2 }),
        summary({ id: "g2", score: 1, oks: 1 }),
      ]),
    ).toBe(false);
    expect(hasNoVotes([summary({ score: 2, loves: 1 })])).toBe(false);
  });

  it("is false for an empty backlog — the empty state is separate", () => {
    expect(hasNoVotes([])).toBe(false);
  });
});
