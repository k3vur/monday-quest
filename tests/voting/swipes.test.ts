import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { swipes } from "../../src/server/db/schema";
import {
  castPointsFor,
  getRoundStateFor,
  getSwipeDeckFor,
  recordSwipeFor,
  resetMySwipesFor,
} from "../../src/server/voting/service";
import { getUnspentPoints } from "../../src/server/voting/rounds";
import {
  atMinutes,
  createGame,
  createRound,
  createUser,
  insertCast,
  insertFlag,
  insertScreenshot,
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
  createGame(db, "gChosen", { status: "chosen", createdAt: atMinutes(4) });
  createGame(db, "gPlaying", { status: "playing", createdAt: atMinutes(5) });
  createGame(db, "gFinished", { status: "finished", createdAt: atMinutes(6) });
  createRound(db, "r1", "open");
  insertCast(db, { id: "c1", userId: "u1", gameId: "gNew", roundId: "r1", points: 2 });
  insertCast(db, { id: "c2", userId: "u2", gameId: "gNew", roundId: "r1", points: 3 });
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
      score: 5,
      myPoints: 2,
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
    insertCast(db, { id: "c1", userId: "u1", gameId: "gOldHigh", roundId: "r1", points: 5 });
    insertCast(db, { id: "c2", userId: "u1", gameId: "gOldTie", roundId: "r1", points: 5 });
    insertCast(db, { id: "c3", userId: "u1", gameId: "gOldLow", roundId: "r1", points: 1 });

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

    await expect(recordSwipeFor(db, "u1", "gChosen", true)).rejects.toThrow(/Only backlog games/);
    await expect(recordSwipeFor(db, "u1", "gPlaying", true)).rejects.toThrow(/Only backlog games/);
    await expect(recordSwipeFor(db, "u1", "gFinished", true)).rejects.toThrow(/Only backlog games/);
    await expect(recordSwipeFor(db, "u1", "missing", true)).rejects.toThrow(/Game not found/);
    expect(await db.select().from(swipes).all()).toHaveLength(0);
  });

  it("never votes by itself and review casting uses normal budget and cap rules", async () => {
    const db = createTestDb();
    seedDeck(db);

    await recordSwipeFor(db, "u1", "gOld", true);
    expect(await getUnspentPoints(db, "u1")).toBe(8);
    const beforeState = await getRoundStateFor(db, "u1");
    expect(beforeState.ranked.find((game) => game.id === "gOld")?.score).toBe(0);

    expect((await castPointsFor(db, "u1", "gOld", 4)).unspentPoints).toBe(4);
    await expect(castPointsFor(db, "u1", "gOld", 2)).rejects.toThrow(/at most 5 points/);
    expect((await castPointsFor(db, "u1", "gMid", 4)).unspentPoints).toBe(0);
    await expect(castPointsFor(db, "u1", "gNew", 3)).rejects.toThrow(/only have 0 points/);
    await expect(castPointsFor(db, "u1", "gMid", 1)).rejects.toThrow(/only have 0 points/);

    const state = await getRoundStateFor(db, "u1");
    expect(state.ranked.find((game) => game.id === "gOld")).toMatchObject({
      score: 4,
      myPoints: 4,
    });
    expect(state.ranked.find((game) => game.id === "gMid")).toMatchObject({
      score: 4,
      myPoints: 4,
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
