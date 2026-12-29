import { describe, expect, it } from "vitest";
import { HEAT_DIVISOR, LOVE_LIMIT, LOVE_WEIGHT } from "../../src/lib/config";
import {
  buildStandings,
  flagLimitReached,
  flagValidationError,
  isBlocked,
  isEligible,
  lovesLeft,
  memberFlagCount,
  nextHeat,
  preSelectGameId,
  voteScore,
  voteStats,
  voteValidationError,
  type VoteLike,
} from "../../src/server/voting/engine";

function vote(overrides: Partial<VoteLike> = {}): VoteLike {
  return {
    userId: "u1",
    gameId: "g1",
    roundId: "r1",
    level: "ok",
    ...overrides,
  };
}

describe("lovesLeft", () => {
  it("counts only my love votes in the round", () => {
    const votes: VoteLike[] = [
      vote({ level: "love" }),
      vote({ gameId: "g2", level: "love" }),
      vote({ gameId: "g3", level: "ok" }),
      vote({ userId: "u2", level: "love" }),
      vote({ roundId: "r2", level: "love" }),
    ];
    expect(lovesLeft("u1", votes, "r1")).toBe(LOVE_LIMIT - 2);
  });

  it("returns the full limit when nothing is loved", () => {
    expect(lovesLeft("u1", [], "r1")).toBe(LOVE_LIMIT);
    expect(lovesLeft("u1", [vote({ level: "ok" })], "r1")).toBe(LOVE_LIMIT);
  });

  it("never goes below zero", () => {
    const votes: VoteLike[] = [
      vote({ level: "love" }),
      vote({ gameId: "g2", level: "love" }),
      vote({ gameId: "g3", level: "love" }),
    ];
    expect(lovesLeft("u1", votes, "r1")).toBe(0);
  });
});

describe("voteStats", () => {
  it("counts loves and oks per game", () => {
    const votes: VoteLike[] = [
      vote({ level: "love" }),
      vote({ userId: "u2", level: "love" }),
      vote({ userId: "u3", level: "ok" }),
      vote({ gameId: "g2", level: "ok" }),
    ];
    expect(voteStats("g1", votes)).toEqual({ loves: 2, oks: 1 });
    expect(voteStats("g2", votes)).toEqual({ loves: 0, oks: 1 });
    expect(voteStats("missing", votes)).toEqual({ loves: 0, oks: 0 });
  });
});

describe("voteScore", () => {
  it("weighs loves, adds oks and heat", () => {
    expect(voteScore({ loves: 2, oks: 3 }, 2)).toBe(2 * LOVE_WEIGHT + 3 + 2);
    expect(voteScore({ loves: 2, oks: 3 }, 0)).toBe(2 * LOVE_WEIGHT + 3);
    expect(voteScore({ loves: 0, oks: 0 }, 5)).toBe(5);
    expect(voteScore({ loves: 0, oks: 0 }, 0)).toBe(0);
  });
});

describe("vote validation", () => {
  it("rejects non-backlog games", () => {
    for (const gameStatus of ["playing", "finished"] as const) {
      expect(
        voteValidationError({
          userId: "u1",
          gameId: "g1",
          level: "ok",
          gameStatus,
          roundStatus: "open",
          roundId: "r1",
          votes: [],
        }),
      ).toMatch(/Only backlog games/);
    }
  });

  it("rejects voting while the round is picking or done", () => {
    expect(
      voteValidationError({
        userId: "u1",
        gameId: "g1",
        level: "ok",
        gameStatus: "backlog",
        roundStatus: "picking",
        roundId: "r1",
        votes: [],
      }),
    ).toMatch(/Voting is closed/);
    expect(
      voteValidationError({
        userId: "u1",
        gameId: "g1",
        level: "ok",
        gameStatus: "backlog",
        roundStatus: "done",
        roundId: "r1",
        votes: [],
      }),
    ).toMatch(/not open/);
  });

  it("rejects a love vote beyond the per-round love limit", () => {
    const votes: VoteLike[] = [
      vote({ level: "love" }),
      vote({ gameId: "g2", level: "love" }),
    ];
    expect(
      voteValidationError({
        userId: "u1",
        gameId: "g3",
        level: "love",
        gameStatus: "backlog",
        roundStatus: "open",
        roundId: "r1",
        votes,
      }),
    ).toMatch(/at most 2 games/);
  });

  it("accepts re-loving a game I already love even at the limit", () => {
    const votes: VoteLike[] = [
      vote({ level: "love" }),
      vote({ gameId: "g2", level: "love" }),
    ];
    expect(
      voteValidationError({
        userId: "u1",
        gameId: "g1",
        level: "love",
        gameStatus: "backlog",
        roundStatus: "open",
        roundId: "r1",
        votes,
      }),
    ).toBeNull();
  });

  it("accepts ok votes regardless of the love limit", () => {
    const votes: VoteLike[] = [
      vote({ level: "love" }),
      vote({ gameId: "g2", level: "love" }),
    ];
    expect(
      voteValidationError({
        userId: "u1",
        gameId: "g3",
        level: "ok",
        gameStatus: "backlog",
        roundStatus: "open",
        roundId: "r1",
        votes,
      }),
    ).toBeNull();
    expect(
      voteValidationError({
        userId: "u1",
        gameId: "g1",
        level: "ok",
        gameStatus: "backlog",
        roundStatus: "open",
        roundId: "r1",
        votes: [],
      }),
    ).toBeNull();
  });
});

describe("flags and block threshold", () => {
  it("treats two or more flags as blocked and fewer as eligible", () => {
    expect(isBlocked(0)).toBe(false);
    expect(isBlocked(1)).toBe(false);
    expect(isBlocked(2)).toBe(true);
    expect(isBlocked(3)).toBe(true);
    expect(isEligible(0)).toBe(true);
    expect(isEligible(1)).toBe(true);
    expect(isEligible(2)).toBe(false);
  });

  it("counts active flags per member", () => {
    const flags = [
      { gameId: "g1", userId: "u1" },
      { gameId: "g2", userId: "u1" },
      { gameId: "g1", userId: "u2" },
    ];
    expect(memberFlagCount("u1", flags)).toBe(2);
    expect(memberFlagCount("u2", flags)).toBe(1);
    expect(flagLimitReached(1)).toBe(false);
    expect(flagLimitReached(2)).toBe(true);
  });

  it("validates flagging against backlog status, idempotence and the limit", () => {
    expect(
      flagValidationError({
        gameStatus: "playing",
        alreadyFlagged: false,
        memberFlagCount: 0,
      }),
    ).toMatch(/Only backlog games/);
    expect(
      flagValidationError({
        gameStatus: "backlog",
        alreadyFlagged: true,
        memberFlagCount: 2,
      }),
    ).toBeNull();
    expect(
      flagValidationError({
        gameStatus: "backlog",
        alreadyFlagged: false,
        memberFlagCount: 2,
      }),
    ).toMatch(/at most 2 games/);
    expect(
      flagValidationError({
        gameStatus: "backlog",
        alreadyFlagged: false,
        memberFlagCount: 1,
      }),
    ).toBeNull();
  });
});

describe("round close math", () => {
  it("decays the frozen score with floor and drops to zero", () => {
    expect(nextHeat(4)).toBe(Math.floor(4 / HEAT_DIVISOR));
    expect(nextHeat(3)).toBe(1);
    expect(nextHeat(1)).toBe(0);
    expect(nextHeat(0)).toBe(0);
  });

  it("sorts standings by score desc with ties by earlier createdAt", () => {
    const standings = buildStandings([
      { gameId: "gLater", score: 4, flagCount: 0, loves: 0, oks: 0, heat: 0, createdAt: new Date("2026-01-02T00:00:00Z") },
      { gameId: "gLow", score: 1, flagCount: 2, loves: 0, oks: 0, heat: 0, createdAt: new Date("2026-01-01T00:00:00Z") },
      { gameId: "gEarlier", score: 4, flagCount: 1, loves: 0, oks: 0, heat: 0, createdAt: new Date("2026-01-01T00:00:00Z") },
      { gameId: "gTop", score: 7, flagCount: 0, loves: 0, oks: 0, heat: 0, createdAt: new Date("2026-01-05T00:00:00Z") },
    ]);
    expect(standings).toEqual([
      { gameId: "gTop", score: 7, flagCount: 0, loves: 0, oks: 0, heat: 0 },
      { gameId: "gEarlier", score: 4, flagCount: 1, loves: 0, oks: 0, heat: 0 },
      { gameId: "gLater", score: 4, flagCount: 0, loves: 0, oks: 0, heat: 0 },
      { gameId: "gLow", score: 1, flagCount: 2, loves: 0, oks: 0, heat: 0 },
    ]);
  });

  it("passes vote components and heat through to the standings entries", () => {
    const standings = buildStandings([
      { gameId: "g1", score: 9, flagCount: 0, loves: 2, oks: 3, heat: 2, createdAt: new Date("2026-01-01T00:00:00Z") },
      { gameId: "g2", score: 0, flagCount: 0, loves: 0, oks: 0, heat: 0, createdAt: new Date("2026-01-02T00:00:00Z") },
    ]);
    expect(standings[0]).toEqual({ gameId: "g1", score: 9, flagCount: 0, loves: 2, oks: 3, heat: 2 });
    expect(standings[1]).toEqual({ gameId: "g2", score: 0, flagCount: 0, loves: 0, oks: 0, heat: 0 });
  });

  it("pre-selects the top eligible game and skips blocked ones", () => {
    expect(
      preSelectGameId([
        { gameId: "gBlocked", score: 9, flagCount: 2, loves: 0, oks: 0, heat: 0 },
        { gameId: "gSecond", score: 5, flagCount: 1, loves: 0, oks: 0, heat: 0 },
        { gameId: "gThird", score: 3, flagCount: 0, loves: 0, oks: 0, heat: 0 },
      ]),
    ).toBe("gSecond");
    expect(
      preSelectGameId([
        { gameId: "gBlocked", score: 9, flagCount: 2, loves: 0, oks: 0, heat: 0 },
        { gameId: "gAlsoBlocked", score: 4, flagCount: 3, loves: 0, oks: 0, heat: 0 },
      ]),
    ).toBeNull();
    expect(preSelectGameId([])).toBeNull();
  });
});
