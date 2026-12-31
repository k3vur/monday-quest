import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { swipes, vetoes, votes } from "../../src/server/db/schema";
import {
  applySwipeDecisionFor,
  getRoundStateFor,
  getSwipeDeckFor,
  recordSwipeFor,
  resetMySwipesFor,
  setVoteFor,
} from "../../src/server/voting/service";
import { getLovesLeft } from "../../src/server/voting/rounds";
import {
  atMinutes,
  createGame,
  createRound,
  createUser,
  insertFlag,
  insertScreenshot,
  insertVote,
} from "./helpers";

function seedDeck(db: ReturnType<typeof createTestDb>) {
  createUser(db, "u1", "Alex");
  createUser(db, "u2", "Sam");
  createGame(db, "gOld", { title: "Old", createdAt: atMinutes(1) });
  createGame(db, "gMid", { title: "Mid", createdAt: atMinutes(2) });
  createGame(db, "gNew", {
    title: "New",
    pitch: "Fresh",
    createdAt: atMinutes(3),
  });
  createGame(db, "gPlaying", { status: "playing", createdAt: atMinutes(5) });
  createGame(db, "gFinished", { status: "finished", createdAt: atMinutes(6) });
  createRound(db, "r1", "open");
  insertVote(db, { id: "v1", userId: "u1", gameId: "gNew", roundId: "r1", level: "love" });
  insertVote(db, { id: "v2", userId: "u2", gameId: "gNew", roundId: "r1", level: "love" });
  insertFlag(db, "gNew", "u2");
  insertScreenshot(db, {
    id: "s2",
    gameId: "gNew",
    filename: "02B.webp",
    caption: "Second",
    createdAt: atMinutes(2),
  });
  insertScreenshot(db, {
    id: "s1",
    gameId: "gNew",
    filename: "01A.webp",
    caption: "First",
    createdAt: atMinutes(1),
  });
  insertScreenshot(db, {
    id: "s3",
    gameId: "gOld",
    filename: "03C.webp",
    caption: "Old shot",
    createdAt: atMinutes(1),
  });
}

describe("getSwipeDeckFor", () => {
  it("returns unswiped backlog games newest first with screenshots and summaries", async () => {
    const db = createTestDb();
    seedDeck(db);

    const deck = await getSwipeDeckFor(db, "u1");
    expect(deck.map((card) => card.id)).toEqual(["gNew", "gMid", "gOld"]);
    expect(deck[0]).toEqual({
      id: "gNew",
      title: "New",
      status: "backlog",
      pitch: "Fresh",
      trailerYoutubeId: null,
      createdAt: "2026-01-10T12:03:00.000Z",
      rawgSlug: null,
      score: 4,
      loves: 2,
      oks: 0,
      heat: 0,
      myVote: "love",
      myFlag: false,
      flagCount: 1,
      blocked: false,
      screenshotCount: 2,
      coverThumb: "/media/gNew/01A_t.webp",
      screenshots: [
        {
          id: "s1",
          url: "/media/gNew/01A.webp",
          thumbUrl: "/media/gNew/01A_t.webp",
          caption: "First",
        },
        {
          id: "s2",
          url: "/media/gNew/02B.webp",
          thumbUrl: "/media/gNew/02B_t.webp",
          caption: "Second",
        },
      ],
    });
    expect(deck[2]?.screenshots).toEqual([
      {
        id: "s3",
        url: "/media/gOld/03C.webp",
        thumbUrl: "/media/gOld/03C_t.webp",
        caption: "Old shot",
      },
    ]);
  });

  it("excludes games swiped by the viewer but not by others", async () => {
    const db = createTestDb();
    seedDeck(db);

    await recordSwipeFor(db, "u1", "gNew", true);
    expect((await getSwipeDeckFor(db, "u1")).map((card) => card.id)).toEqual(["gMid", "gOld"]);
    expect((await getSwipeDeckFor(db, "u2")).map((card) => card.id)).toEqual(["gNew", "gMid", "gOld"]);
  });

  it("shows games added since the round opened first, then the older backlog by score", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createRound(db, "r1", "open", { openedAt: atMinutes(0) });
    createGame(db, "gOldHigh", { createdAt: atMinutes(-30) });
    createGame(db, "gOldLow", { createdAt: atMinutes(-10) });
    createGame(db, "gOldTie", { createdAt: atMinutes(-20) });
    createGame(db, "gFresh", { createdAt: atMinutes(5) });
    createGame(db, "gFresher", { createdAt: atMinutes(9) });
    insertVote(db, { id: "v1", userId: "u1", gameId: "gOldHigh", roundId: "r1", level: "love" });
    insertVote(db, { id: "v2", userId: "u1", gameId: "gOldTie", roundId: "r1", level: "love" });
    insertVote(db, { id: "v3", userId: "u1", gameId: "gOldLow", roundId: "r1", level: "ok" });

    expect((await getSwipeDeckFor(db, "u1")).map((card) => card.id)).toEqual([
      "gFresher",
      "gFresh",
      "gOldHigh",
      "gOldTie",
      "gOldLow",
    ]);
  });
});

describe("recordSwipeFor", () => {
  it("is idempotent per user and game", async () => {
    const db = createTestDb();
    seedDeck(db);

    await recordSwipeFor(db, "u1", "gNew", true);
    await recordSwipeFor(db, "u1", "gNew", true);
    let rows = await db.select().from(swipes).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: "u1", gameId: "gNew", liked: true });

    await recordSwipeFor(db, "u1", "gNew", false);
    rows = await db.select().from(swipes).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: "u1", gameId: "gNew", liked: false });
    expect((await getSwipeDeckFor(db, "u1")).map((card) => card.id)).toEqual(["gMid", "gOld"]);
  });

  it("rejects non-backlog and unknown games", async () => {
    const db = createTestDb();
    seedDeck(db);

    await expect(recordSwipeFor(db, "u1", "gPlaying", true)).rejects.toThrow(/Only backlog games/);
    await expect(recordSwipeFor(db, "u1", "gFinished", true)).rejects.toThrow(/Only backlog games/);
    await expect(recordSwipeFor(db, "u1", "missing", true)).rejects.toThrow(/Game not found/);
    expect(await db.select().from(swipes).all()).toHaveLength(0);
  });

  it("recordSwipeFor never votes by itself; setVoteFor keeps normal love-limit rules", async () => {
    const db = createTestDb();
    seedDeck(db);

    await recordSwipeFor(db, "u1", "gOld", true);
    expect(await getLovesLeft(db, "u1")).toBe(1);
    const beforeState = await getRoundStateFor(db, "u1");
    expect(beforeState.ranked.find((game) => game.id === "gOld")?.score).toBe(0);

    expect((await setVoteFor(db, "u1", "gOld", "love")).lovesLeft).toBe(0);
    await expect(setVoteFor(db, "u1", "gMid", "love")).rejects.toThrow(
      /at most 2 games per round/,
    );
    await setVoteFor(db, "u1", "gMid", "ok");

    const state = await getRoundStateFor(db, "u1");
    expect(state.ranked.find((game) => game.id === "gOld")).toMatchObject({
      score: 2,
      myVote: "love",
    });
    expect(state.ranked.find((game) => game.id === "gMid")).toMatchObject({
      score: 1,
      myVote: "ok",
    });
  });
});

describe("resetMySwipesFor", () => {
  it("clears only the caller's swipes", async () => {
    const db = createTestDb();
    seedDeck(db);

    await recordSwipeFor(db, "u1", "gNew", true);
    await recordSwipeFor(db, "u2", "gMid", false);
    await resetMySwipesFor(db, "u1");

    expect((await db.select().from(swipes).all()).map((row) => [row.userId, row.gameId])).toEqual([
      ["u2", "gMid"],
    ]);
    expect((await getSwipeDeckFor(db, "u1")).map((card) => card.id)).toEqual(["gNew", "gMid", "gOld"]);
    expect((await getSwipeDeckFor(db, "u2")).map((card) => card.id)).toEqual(["gNew", "gOld"]);
  });
});

describe("applySwipeDecisionFor", () => {
  it("like downgrades my love to ok, frees the love slot, and records the swipe", async () => {
    const db = createTestDb();
    seedDeck(db);

    const result = await applySwipeDecisionFor(db, "u1", "gNew", "like");
    expect(result).toEqual({ lovesLeft: 2, myFlags: 0 });

    const state = await getRoundStateFor(db, "u1");
    expect(state.ranked.find((game) => game.id === "gNew")).toMatchObject({ myVote: "ok" });
    const rows = await db.select().from(swipes).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: "u1", gameId: "gNew", liked: true });
    expect((await getSwipeDeckFor(db, "u1")).map((card) => card.id)).not.toContain("gNew");
  });

  it("like clears my flag on that game", async () => {
    const db = createTestDb();
    seedDeck(db);
    insertFlag(db, "gMid", "u1");

    const result = await applySwipeDecisionFor(db, "u1", "gMid", "like");
    expect(result.myFlags).toBe(0);
    expect(result.lovesLeft).toBe(1); // u1's gNew love untouched

    const state = await getRoundStateFor(db, "u1");
    expect(state.ranked.find((game) => game.id === "gMid")).toMatchObject({
      myVote: "ok",
      myFlag: false,
      flagCount: 0,
    });
  });

  it("pass withdraws my vote and records the swipe", async () => {
    const db = createTestDb();
    seedDeck(db);

    const result = await applySwipeDecisionFor(db, "u1", "gNew", "pass");
    expect(result.lovesLeft).toBe(2);

    const state = await getRoundStateFor(db, "u1");
    expect(state.ranked.find((game) => game.id === "gNew")?.myVote).toBeNull();
    const rows = await db.select().from(swipes).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ gameId: "gNew", liked: false });
  });

  it("love casts a love, clears my flag, and spends the slot", async () => {
    const db = createTestDb();
    seedDeck(db);
    insertFlag(db, "gMid", "u1");

    const result = await applySwipeDecisionFor(db, "u1", "gMid", "love");
    expect(result.lovesLeft).toBe(0); // gNew love + gMid love = LOVE_LIMIT
    expect(result.myFlags).toBe(0);

    const state = await getRoundStateFor(db, "u1");
    expect(state.ranked.find((game) => game.id === "gMid")).toMatchObject({
      myVote: "love",
      myFlag: false,
    });
    const rows = await db.select().from(swipes).all();
    expect(rows[0]).toMatchObject({ gameId: "gMid", liked: true });
  });

  it("love refused at the limit leaves vote and swipe untouched", async () => {
    const db = createTestDb();
    seedDeck(db);
    insertVote(db, { id: "vX", userId: "u1", gameId: "gMid", roundId: "r1", level: "love" });

    await expect(applySwipeDecisionFor(db, "u1", "gOld", "love")).rejects.toThrow(
      /at most 2 games per round/,
    );
    expect(await db.select().from(swipes).all()).toHaveLength(0);
    const state = await getRoundStateFor(db, "u1");
    expect(state.ranked.find((game) => game.id === "gOld")?.myVote).toBeNull();
  });

  it("nope flags the game, withdraws my vote, and records the swipe", async () => {
    const db = createTestDb();
    seedDeck(db);
    insertVote(db, { id: "vY", userId: "u1", gameId: "gMid", roundId: "r1", level: "ok" });

    const result = await applySwipeDecisionFor(db, "u1", "gMid", "nope");
    expect(result.myFlags).toBe(1);
    expect(result.lovesLeft).toBe(1); // u1's gNew love untouched

    const state = await getRoundStateFor(db, "u1");
    expect(state.ranked.find((game) => game.id === "gMid")).toMatchObject({
      myVote: null,
      myFlag: true,
      flagCount: 1,
    });
    const rows = await db.select().from(swipes).all();
    expect(rows[0]).toMatchObject({ gameId: "gMid", liked: false });
  });

  it("nope refused at the flag limit writes nothing and keeps my vote", async () => {
    const db = createTestDb();
    seedDeck(db);
    insertFlag(db, "gMid", "u1");
    insertFlag(db, "gOld", "u1"); // u1 at NOPE_LIMIT

    await expect(applySwipeDecisionFor(db, "u1", "gNew", "nope")).rejects.toThrow(
      /at most 2 games at a time/,
    );
    const state = await getRoundStateFor(db, "u1");
    expect(state.ranked.find((game) => game.id === "gNew")?.myVote).toBe("love");
    expect(await db.select().from(swipes).all()).toHaveLength(0);
  });

  it("rejects unknown games before any write", async () => {
    const db = createTestDb();
    seedDeck(db);

    await expect(applySwipeDecisionFor(db, "u1", "missing", "like")).rejects.toThrow(
      /Game not found/,
    );
    expect(await db.select().from(swipes).all()).toHaveLength(0);
  });

  it("rejects non-backlog games before any write", async () => {
    const db = createTestDb();
    seedDeck(db);

    await expect(applySwipeDecisionFor(db, "u1", "gPlaying", "like")).rejects.toThrow(
      /Only backlog games can be swiped/,
    );
    await expect(applySwipeDecisionFor(db, "u1", "gFinished", "pass")).rejects.toThrow(
      /Only backlog games can be swiped/,
    );
    expect(await db.select().from(swipes).all()).toHaveLength(0);
  });

  it("rejects decisions while a round is picking before any write", async () => {
    const db = createTestDb();
    seedDeck(db);
    createRound(db, "r2", "picking");

    await expect(applySwipeDecisionFor(db, "u1", "gMid", "nope")).rejects.toThrow(
      /Voting is closed/,
    );
    expect(await db.select().from(swipes).all()).toHaveLength(0);
    expect((await db.select().from(vetoes).all()).filter((v) => v.userId === "u1")).toHaveLength(0);
    // my existing vote row survives untouched
    const voteRows = await db.select().from(votes).all();
    expect(voteRows.filter((v) => v.userId === "u1" && v.gameId === "gNew")).toHaveLength(1);
  });

  it("is idempotent on retry", async () => {
    const db = createTestDb();
    seedDeck(db);

    await applySwipeDecisionFor(db, "u1", "gOld", "like");
    await applySwipeDecisionFor(db, "u1", "gOld", "like");
    expect(await db.select().from(swipes).all()).toHaveLength(1);
    let voteRows = await db.select().from(votes).all();
    expect(voteRows.filter((v) => v.userId === "u1" && v.gameId === "gOld")).toHaveLength(1);

    await applySwipeDecisionFor(db, "u1", "gOld", "nope");
    await applySwipeDecisionFor(db, "u1", "gOld", "nope");
    expect((await db.select().from(vetoes).all()).filter((v) => v.userId === "u1")).toHaveLength(1);
    expect(await db.select().from(swipes).all()).toHaveLength(1);
    voteRows = await db.select().from(votes).all();
    expect(voteRows.filter((v) => v.userId === "u1" && v.gameId === "gOld")).toHaveLength(0);
  });
});
