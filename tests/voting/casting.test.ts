import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { casts, rounds } from "../../src/server/db/schema";
import { closeRound } from "../../src/server/voting/rounds";
import { getUnspentPoints } from "../../src/server/voting/rounds";
import {
  castPointsFor,
  getRoundStateFor,
  revokePointsFor,
  uncastPointFor,
} from "../../src/server/voting/service";
import { computeUnspentPoints } from "../../src/server/auth/users";
import {
  atMinutes,
  createGame,
  createRound,
  createUser,
  insertCast,
  insertFlag,
  insertScreenshot,
} from "./helpers";

describe("castPointsFor", () => {
  it("opens a round lazily and returns the remaining budget", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");

    const first = castPointsFor(db, "u1", "g1", 3);
    expect(first.unspentPoints).toBe(7);
    const openRounds = db.select().from(rounds).all();
    expect(openRounds).toHaveLength(1);
    expect(openRounds[0]?.status).toBe("open");

    const second = castPointsFor(db, "u1", "g1", 2);
    expect(second.unspentPoints).toBe(5);

    const rows = db.select().from(casts).all();
    expect(rows).toHaveLength(2);
    expect(rows.every((cast) => cast.roundId === openRounds[0]?.id)).toBe(true);
    expect(rows.every((cast) => cast.status === "active" && !cast.carried)).toBe(true);
    expect(rows.map((cast) => cast.points).sort()).toEqual([2, 3]);
    expect(computeUnspentPoints(db, "u1")).toBe(5);
  });

  it("rejects casts on non-backlog games", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gChosen", { status: "chosen" });
    createGame(db, "gPlaying", { status: "playing" });
    createGame(db, "gFinished", { status: "finished" });

    for (const gameId of ["gChosen", "gPlaying", "gFinished"]) {
      expect(() => castPointsFor(db, "u1", gameId, 2)).toThrow(/Only backlog games/);
    }
    expect(db.select().from(casts).all()).toHaveLength(0);
    expect(db.select().from(rounds).all()).toHaveLength(0);
  });

  it("rejects casts while the round is picking", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");
    closeRound(db, "finish");

    expect(() => castPointsFor(db, "u1", "g1", 1)).toThrow(/Voting is closed/);
    expect(db.select().from(casts).all()).toHaveLength(0);
    const round = db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(round?.status).toBe("picking");

    const state = getRoundStateFor(db, "u1");
    expect(state.round).toEqual({
      id: "r1",
      status: "picking",
      unspentPoints: 10,
      standings: [{ gameId: "g1", score: 0, flagCount: 0 }],
    });
    expect(state.ranked.map((game) => game.id)).toEqual(["g1"]);
  });

  it("counts carried and fresh casts together against the per-game cap", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");
    insertCast(db, { id: "cCarried", userId: "u1", gameId: "g1", roundId: "r1", points: 3, carried: true });
    insertCast(db, { id: "cFresh", userId: "u1", gameId: "g1", roundId: "r1", points: 1 });

    expect(() => castPointsFor(db, "u1", "g1", 2)).toThrow(/at most 5 points/);
    const ok = castPointsFor(db, "u1", "g1", 1);
    expect(ok.unspentPoints).toBe(8);
    expect(() => castPointsFor(db, "u1", "g1", 1)).toThrow(/at most 5 points/);
  });

  it("enforces the shared budget across games", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gA");
    createGame(db, "gB");
    createGame(db, "gC");

    expect(castPointsFor(db, "u1", "gA", 4).unspentPoints).toBe(6);
    expect(castPointsFor(db, "u1", "gB", 2).unspentPoints).toBe(4);
    expect(() => castPointsFor(db, "u1", "gC", 5)).toThrow(/only have 4 points/);
    expect(castPointsFor(db, "u1", "gC", 4).unspentPoints).toBe(0);
    expect(() => castPointsFor(db, "u1", "gB", 1)).toThrow(/only have 0 points/);
  });

  it("keeps budgets independent per member while scores sum across members", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createUser(db, "u2", "Sam");
    createGame(db, "g1");

    castPointsFor(db, "u1", "g1", 5);
    castPointsFor(db, "u2", "g1", 5);

    const stateU1 = getRoundStateFor(db, "u1");
    const stateU2 = getRoundStateFor(db, "u2");
    expect(stateU1.round.unspentPoints).toBe(5);
    expect(stateU2.round.unspentPoints).toBe(5);
    expect(stateU1.ranked[0]).toMatchObject({ id: "g1", score: 10, myPoints: 5 });
    expect(stateU2.ranked[0]).toMatchObject({ id: "g1", score: 10, myPoints: 5 });
  });

  it("rejects non-positive and fractional points", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    expect(() => castPointsFor(db, "u1", "g1", 0)).toThrow(/at least 1 point/);
    expect(() => castPointsFor(db, "u1", "g1", -2)).toThrow(/at least 1 point/);
    expect(() => castPointsFor(db, "u1", "g1", 1.5)).toThrow(/at least 1 point/);
    expect(db.select().from(casts).all()).toHaveLength(0);
  });
});

describe("revokePointsFor", () => {
  it("refunds fresh casts", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createGame(db, "g2");

    castPointsFor(db, "u1", "g1", 3);
    const second = castPointsFor(db, "u1", "g2", 2);
    expect(second.unspentPoints).toBe(5);

    const firstCast = db.select().from(casts).where(eq(casts.gameId, "g1")).get()!;
    const revoked = revokePointsFor(db, "u1", firstCast.id);
    expect(revoked.unspentPoints).toBe(8);

    const row = db.select().from(casts).where(eq(casts.id, firstCast.id)).get();
    expect(row?.status).toBe("revoked");
    expect(row?.revokedAt).toBeInstanceOf(Date);
    expect(computeUnspentPoints(db, "u1")).toBe(8);

    expect(() => revokePointsFor(db, "u1", firstCast.id)).toThrow(/no longer be revoked/);
  });

  it("withdraws carried casts without refunding budget", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createGame(db, "g2");
    createRound(db, "r1", "open");
    insertCast(db, { id: "cCarried", userId: "u1", gameId: "g1", roundId: "r1", points: 4, carried: true });
    insertCast(db, { id: "cFresh", userId: "u1", gameId: "g2", roundId: "r1", points: 2 });

    expect(getUnspentPoints(db, "u1")).toBe(8);
    expect(revokePointsFor(db, "u1", "cCarried").unspentPoints).toBe(8);
    expect(db.select().from(casts).where(eq(casts.id, "cCarried")).get()?.status).toBe("revoked");

    expect(getRoundStateFor(db, "u1").ranked.find((game) => game.id === "g1")?.score).toBe(0);
    expect(revokePointsFor(db, "u1", "cFresh").unspentPoints).toBe(10);
  });

  it("rejects other members' casts, consumed casts and revokes while picking", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createUser(db, "u2", "Sam");
    createGame(db, "g1");
    createGame(db, "g2");
    createRound(db, "r1", "open");
    insertCast(db, { id: "cU1", userId: "u1", gameId: "g1", roundId: "r1", points: 2 });
    insertCast(db, { id: "cConsumed", userId: "u1", gameId: "g2", roundId: "r1", points: 2, status: "consumed" });

    expect(() => revokePointsFor(db, "u2", "cU1")).toThrow(/Cast not found/);
    expect(() => revokePointsFor(db, "u1", "missing")).toThrow(/Cast not found/);
    expect(() => revokePointsFor(db, "u1", "cConsumed")).toThrow(/no longer be revoked/);
    expect(db.select().from(casts).where(eq(casts.id, "cU1")).get()?.status).toBe("active");

    closeRound(db, "finish");
    expect(() => revokePointsFor(db, "u1", "cU1")).toThrow(/Voting is closed/);
    expect(db.select().from(casts).where(eq(casts.id, "cU1")).get()?.status).toBe("active");
  });
});

describe("uncastPointFor", () => {
  it("removes one fresh point at a time and refunds the budget", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");

    castPointsFor(db, "u1", "g1", 3);
    expect(uncastPointFor(db, "u1", "g1").unspentPoints).toBe(8);
    expect(uncastPointFor(db, "u1", "g1").unspentPoints).toBe(9);
    expect(uncastPointFor(db, "u1", "g1").unspentPoints).toBe(10);

    const rows = db.select().from(casts).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("revoked");
    expect(rows[0]?.revokedAt).toBeInstanceOf(Date);
    expect(() => uncastPointFor(db, "u1", "g1")).toThrow(/no points on this game/);
  });

  it("reduces carried points without refunding budget", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");
    insertCast(db, { id: "cCarried", userId: "u1", gameId: "g1", roundId: "r1", points: 2, carried: true });

    expect(uncastPointFor(db, "u1", "g1").unspentPoints).toBe(10);
    expect(db.select().from(casts).where(eq(casts.id, "cCarried")).get()?.points).toBe(1);
    expect(uncastPointFor(db, "u1", "g1").unspentPoints).toBe(10);
    expect(db.select().from(casts).where(eq(casts.id, "cCarried")).get()?.status).toBe("revoked");
  });

  it("prefers reducing fresh casts before carried ones", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");
    insertCast(db, { id: "cCarried", userId: "u1", gameId: "g1", roundId: "r1", points: 3, carried: true });
    insertCast(db, { id: "cFresh", userId: "u1", gameId: "g1", roundId: "r1", points: 1 });

    expect(uncastPointFor(db, "u1", "g1").unspentPoints).toBe(10);
    expect(db.select().from(casts).where(eq(casts.id, "cFresh")).get()?.status).toBe("revoked");
    expect(db.select().from(casts).where(eq(casts.id, "cCarried")).get()?.points).toBe(3);
  });
});

describe("getRoundStateFor", () => {
  it("opens a round lazily and ranks backlog games with vote and flag summaries", () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createUser(db, "u2", "Sam");
    createGame(db, "gLow", {
      title: "Low",
      platform: "PC",
      createdAt: atMinutes(1),
    });
    createGame(db, "gHigh", {
      title: "High",
      platform: "Switch",
      pitch: "Great pitch",
      trailerYoutubeId: "abcdefghijk",
      createdAt: atMinutes(2),
    });
    createGame(db, "gPlaying", { status: "playing" });
    createRound(db, "r1", "open");
    insertCast(db, { id: "c1", userId: "u1", gameId: "gHigh", roundId: "r1", points: 2 });
    insertCast(db, { id: "c2", userId: "u2", gameId: "gHigh", roundId: "r1", points: 4 });
    insertCast(db, { id: "c3", userId: "u2", gameId: "gLow", roundId: "r1", points: 1 });
    insertFlag(db, "gHigh", "u1");
    insertFlag(db, "gHigh", "u2");
    insertFlag(db, "gLow", "u1");
    insertScreenshot(db, { id: "s1", gameId: "gHigh", filename: "01A.webp", caption: "One", createdAt: atMinutes(1) });
    insertScreenshot(db, { id: "s2", gameId: "gHigh", filename: "02B.webp", caption: "Two", createdAt: atMinutes(2) });

    const state = getRoundStateFor(db, "u1");
    expect(state.round).toEqual({ id: "r1", status: "open", unspentPoints: 8 });
    expect("standings" in state.round).toBe(false);
    expect(state.ranked).toEqual([
      {
        id: "gHigh",
        title: "High",
        platform: "Switch",
        minPlayers: null,
        maxPlayers: null,
        status: "backlog",
        pitch: "Great pitch",
        trailerYoutubeId: "abcdefghijk",
        score: 6,
        myPoints: 2,
        myFlag: true,
        flagCount: 2,
        blocked: true,
        screenshotCount: 2,
        coverThumb: "/media/gHigh/01A_t.webp",
      },
      {
        id: "gLow",
        title: "Low",
        platform: "PC",
        minPlayers: null,
        maxPlayers: null,
        status: "backlog",
        pitch: "",
        trailerYoutubeId: null,
        score: 1,
        myPoints: 0,
        myFlag: true,
        flagCount: 1,
        blocked: false,
        screenshotCount: 0,
        coverThumb: null,
      },
    ]);
  });
});
