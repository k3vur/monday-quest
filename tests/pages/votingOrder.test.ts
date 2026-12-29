import { describe, expect, it } from "vitest";
import {
  splitVotingTiers,
  votingTiersOrdered,
} from "../../src/components/VotingOrder.ts";
import type { GameSummary } from "../../src/lib/types.ts";

function game(
  id: string,
  createdAt: string,
  score = 0,
): GameSummary {
  return {
    id,
    title: id,
    status: "backlog",
    pitch: "",
    trailerYoutubeId: null,
    createdAt,
    rawgSlug: null,
    score,
    loves: 0,
    oks: 0,
    heat: 0,
    myVote: null,
    myFlag: false,
    flagCount: 0,
    blocked: false,
    screenshotCount: 0,
    coverThumb: null,
  };
}

const CUTOFF = Date.parse("2026-11-10T00:00:00.000Z");

describe("splitVotingTiers", () => {
  it("splits games added after the cutoff into the fresh tier, newest first", () => {
    const tiers = splitVotingTiers(
      [
        game("old-a", "2026-11-01T00:00:00.000Z", 3),
        game("new-b", "2026-11-20T00:00:00.000Z"),
        game("new-a", "2026-11-15T00:00:00.000Z"),
      ],
      CUTOFF,
    );
    expect(tiers.fresh.map((item) => item.id)).toEqual(["new-b", "new-a"]);
    expect(tiers.older.map((item) => item.id)).toEqual(["old-a"]);
  });

  it("sorts the older tier by score descending, ties by earlier addition", () => {
    const tiers = splitVotingTiers(
      [
        game("late-low", "2026-11-09T00:00:00.000Z", 1),
        game("early-tie", "2026-11-01T00:00:00.000Z", 5),
        game("late-tie", "2026-11-05T00:00:00.000Z", 5),
        game("high", "2026-11-02T00:00:00.000Z", 9),
      ],
      CUTOFF,
    );
    expect(tiers.older.map((item) => item.id)).toEqual([
      "high",
      "early-tie",
      "late-tie",
      "late-low",
    ]);
  });

  it("breaks fresh-tier ties by score descending", () => {
    const sameTime = "2026-11-20T00:00:00.000Z";
    const tiers = splitVotingTiers(
      [game("a", sameTime, 1), game("b", sameTime, 9)],
      CUTOFF,
    );
    expect(tiers.fresh.map((item) => item.id)).toEqual(["b", "a"]);
  });

  it("treats a game added exactly at the cutoff as older", () => {
    const tiers = splitVotingTiers(
      [game("boundary", "2026-11-10T00:00:00.000Z")],
      CUTOFF,
    );
    expect(tiers.fresh).toEqual([]);
    expect(tiers.older.map((item) => item.id)).toEqual(["boundary"]);
  });

  it("returns empty tiers for an empty list", () => {
    expect(splitVotingTiers([], CUTOFF)).toEqual({ fresh: [], older: [] });
  });

  it("does not mutate the input array", () => {
    const input = [game("a", "2026-11-20T00:00:00.000Z"), game("b", "2026-11-01T00:00:00.000Z")];
    const snapshot = input.map((item) => item.id);
    splitVotingTiers(input, CUTOFF);
    expect(input.map((item) => item.id)).toEqual(snapshot);
  });
});

describe("votingTiersOrdered", () => {
  it("concatenates fresh before older", () => {
    const ordered = votingTiersOrdered(
      splitVotingTiers(
        [
          game("old", "2026-11-01T00:00:00.000Z", 5),
          game("new", "2026-11-20T00:00:00.000Z"),
        ],
        CUTOFF,
      ),
    );
    expect(ordered.map((item) => item.id)).toEqual(["new", "old"]);
  });
});
