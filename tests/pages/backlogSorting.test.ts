import { describe, expect, it } from "vitest";
import {
  formatAddedDate,
  scoreRanks,
  sortBacklogGames,
} from "../../src/components/BacklogSorting.ts";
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
    myPoints: 0,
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

describe("sortBacklogGames", () => {
  const games = [
    game("hades", 5),
    game("balatro", 5),
    game("split", 4),
    game("blue", 7),
  ];

  it("sorts by score descending with earlier additions first on ties", () => {
    const sorted = sortBacklogGames(games, createdAtById, "score");
    expect(sorted.map((item) => item.id)).toEqual([
      "blue",
      "hades",
      "balatro",
      "split",
    ]);
  });

  it("sorts by recently added, newest first", () => {
    const sorted = sortBacklogGames(games, createdAtById, "recent");
    expect(sorted.map((item) => item.id)).toEqual([
      "blue",
      "split",
      "balatro",
      "hades",
    ]);
  });

  it("breaks recent ties by score descending", () => {
    const sameTime = {
      a: "2026-11-20T00:00:00.000Z",
      b: "2026-11-20T00:00:00.000Z",
    };
    const sorted = sortBacklogGames(
      [game("a", 1), game("b", 9)],
      sameTime,
      "recent",
    );
    expect(sorted.map((item) => item.id)).toEqual(["b", "a"]);
  });

  it("puts games without a creation date last when sorting by recent", () => {
    const sorted = sortBacklogGames(
      [game("unknown", 9), game("hades", 1)],
      createdAtById,
      "recent",
    );
    expect(sorted.map((item) => item.id)).toEqual(["hades", "unknown"]);
  });

  it("does not mutate the input array", () => {
    const input = [game("hades", 5), game("blue", 7)];
    const snapshot = input.map((item) => item.id);
    sortBacklogGames(input, createdAtById, "score");
    sortBacklogGames(input, createdAtById, "recent");
    expect(input.map((item) => item.id)).toEqual(snapshot);
  });
});

describe("scoreRanks", () => {
  it("maps each game to its rank in score order", () => {
    const games = [game("hades", 5), game("balatro", 5), game("blue", 7)];
    expect(scoreRanks(games, createdAtById)).toEqual({
      blue: 1,
      hades: 2,
      balatro: 3,
    });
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
