import { describe, expect, it } from "vitest";
import { preselectedPickId } from "../../src/components/NextPickState";

const standings = [
  { gameId: "blocked-top", score: 12, flagCount: 2, loves: 0, oks: 0, heat: 0 },
  { gameId: "deleted", score: 9, flagCount: 0, loves: 0, oks: 0, heat: 0 },
  { gameId: "eligible-second", score: 7, flagCount: 1, loves: 0, oks: 0, heat: 0 },
  { gameId: "eligible-third", score: 3, flagCount: 0, loves: 0, oks: 0, heat: 0 },
];

describe("preselectedPickId", () => {
  it("skips blocked games, non-backlog games, and picks the first eligible standing", () => {
    const backlogIds = new Set(["blocked-top", "eligible-second", "eligible-third"]);
    expect(preselectedPickId(standings, backlogIds)).toBe("eligible-second");
  });

  it("returns null when no standing game is still in the backlog", () => {
    const backlogIds = new Set(["freshly-added"]);
    expect(preselectedPickId(standings, backlogIds)).toBeNull();
  });

  it("returns null when every backlog game in the standings is blocked", () => {
    const blockedStandings = [
      { gameId: "a", score: 5, flagCount: 2, loves: 0, oks: 0, heat: 0 },
      { gameId: "b", score: 4, flagCount: 3, loves: 0, oks: 0, heat: 0 },
    ];
    const backlogIds = new Set(["a", "b"]);
    expect(preselectedPickId(blockedStandings, backlogIds)).toBeNull();
  });

  it("handles empty standings", () => {
    expect(preselectedPickId([], new Set(["a"]))).toBeNull();
  });
});
