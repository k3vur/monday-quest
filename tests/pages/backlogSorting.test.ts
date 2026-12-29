import { describe, expect, it } from "vitest";
import { formatAddedDate, scoreRanks } from "../../src/components/BacklogSorting.ts";
import type { GameSummary } from "../../src/lib/types.ts";

function game(id: string, score: number, title = id): GameSummary {
  return {
    id,
    title,
    status: "backlog",
    pitch: "",
    trailerYoutubeId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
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

const createdAtById: Record<string, string> = {
  hades: "2026-11-01T00:00:00.000Z",
  balatro: "2026-11-05T00:00:00.000Z",
  split: "2026-11-10T00:00:00.000Z",
  blue: "2026-11-15T00:00:00.000Z",
};

describe("scoreRanks", () => {
  it("ranks by score descending with earlier additions first on ties", () => {
    const games = [game("hades", 5), game("balatro", 5), game("blue", 7)];
    expect(scoreRanks(games, createdAtById)).toEqual({
      blue: 1,
      hades: 2,
      balatro: 3,
    });
  });

  it("does not mutate the input array", () => {
    const input = [game("hades", 5), game("blue", 7)];
    const snapshot = input.map((item) => item.id);
    scoreRanks(input, createdAtById);
    expect(input.map((item) => item.id)).toEqual(snapshot);
  });
});

describe("formatAddedDate", () => {
  it("formats a valid ISO timestamp as a date", () => {
    expect(formatAddedDate("2026-11-15T12:30:00.000Z")).toBe("2026-11-15");
  });

  it("returns null for missing or invalid timestamps", () => {
    expect(formatAddedDate(undefined)).toBeNull();
    expect(formatAddedDate("not-a-date")).toBeNull();
  });
});
