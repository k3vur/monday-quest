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
  it("opens a round lazily and returns the remaining budget", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");

    const first = await castPointsFor(db, "u1", "g1", 3);
    expect(first.unspentPoints).toBe(7);
    const openRounds = await db.select().from(rounds).all();
    expect(openRounds).toHaveLength(1);
    expect(openRounds[0]?.status).toBe("open");

    const second = await castPointsFor(db, "u1", "g1", 2);
    expect(second.unspentPoints).toBe(5);

    const rows = await db.select().from(casts).all();
    expect(rows).toHaveLength(2);
    expect(rows.every((cast) => cast.roundId === openRounds[0]?.id)).toBe(true);
    expect(rows.every((cast) => cast.status === "active" && !cast.carried)).toBe(true);
    expect(rows.map((cast) => cast.points).sort()).toEqual([2, 3]);
    expect(await computeUnspentPoints(db, "u1")).toBe(5);
  });

  it("rejects casts on non-backlog games", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gChosen", { status: "chosen" });
    createGame(db, "gPlaying", { status: "playing" });
    createGame(db, "gFinished", { status: "finished" });

    for (const gameId of ["gChosen", "gPlaying", "gFinished"]) {
      await expect(castPointsFor(db, "u1", gameId, 2)).rejects.toThrow(/Only backlog games/);
    }
    expect(await db.select().from(casts).all()).toHaveLength(0);
    expect(await db.select().from(rounds).all()).toHaveLength(0);
  });

  it("rejects casts while the round is picking", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");
    await closeRound(db, "finish");

    await expect(castPointsFor(db, "u1", "g1", 1)).rejects.toThrow(/Voting is closed/);
    expect(await db.select().from(casts).all()).toHaveLength(0);
    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(round?.status).toBe("picking");

    const state = await getRoundStateFor(db, "u1");
    expect(state.round).toEqual({
      id: "r1",
      status: "picking",
      openedAt: "2026-01-10T12:00:00.000Z",
      unspentPoints: 10,
      standings: [{ gameId: "g1", score: 0, flagCount: 0 }],
    });
    expect(state.ranked.map((game) => game.id)).toEqual(["g1"]);
  });

  it("counts carried and fresh casts together against the per-game cap", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");
    insertCast(db, { id: "cCarried", userId: "u1", gameId: "g1", roundId: "r1", points: 3, carried: true });
    insertCast(db, { id: "cFresh", userId: "u1", gameId: "g1", roundId: "r1", points: 1 });

    await expect(castPointsFor(db, "u1", "g1", 2)).rejects.toThrow(/at most 5 points/);
    const ok = await castPointsFor(db, "u1", "g1", 1);
    expect(ok.unspentPoints).toBe(8);
    await expect(castPointsFor(db, "u1", "g1", 1)).rejects.toThrow(/at most 5 points/);
  });

  it("enforces the shared budget across games", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gA");
    createGame(db, "gB");
    createGame(db, "gC");

    expect((await castPointsFor(db, "u1", "gA", 4)).unspentPoints).toBe(6);
    expect((await castPointsFor(db, "u1", "gB", 2)).unspentPoints).toBe(4);
    await expect(castPointsFor(db, "u1", "gC", 5)).rejects.toThrow(/only have 4 points/);
    expect((await castPointsFor(db, "u1", "gC", 4)).unspentPoints).toBe(0);
    await expect(castPointsFor(db, "u1", "gB", 1)).rejects.toThrow(/only have 0 points/);
  });

  it("keeps budgets independent per member while scores sum across members", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createUser(db, "u2", "Sam");
    createGame(db, "g1");

    await castPointsFor(db, "u1", "g1", 5);
    await castPointsFor(db, "u2", "g1", 5);

    const stateU1 = await getRoundStateFor(db, "u1");
    const stateU2 = await getRoundStateFor(db, "u2");
    expect(stateU1.round.unspentPoints).toBe(5);
    expect(stateU2.round.unspentPoints).toBe(5);
    expect(stateU1.ranked[0]).toMatchObject({ id: "g1", score: 10, myPoints: 5 });
    expect(stateU2.ranked[0]).toMatchObject({ id: "g1", score: 10, myPoints: 5 });
  });

  it("rejects non-positive and fractional points", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    await expect(castPointsFor(db, "u1", "g1", 0)).rejects.toThrow(/at least 1 point/);
    await expect(castPointsFor(db, "u1", "g1", -2)).rejects.toThrow(/at least 1 point/);
    await expect(castPointsFor(db, "u1", "g1", 1.5)).rejects.toThrow(/at least 1 point/);
    expect(await db.select().from(casts).all()).toHaveLength(0);
  });
});

describe("revokePointsFor", () => {
  it("refunds fresh casts", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createGame(db, "g2");

    await castPointsFor(db, "u1", "g1", 3);
    const second = await castPointsFor(db, "u1", "g2", 2);
    expect(second.unspentPoints).toBe(5);

    const firstCast = (await db.select().from(casts).where(eq(casts.gameId, "g1")).get())!;
    const revoked = await revokePointsFor(db, "u1", firstCast.id);
    expect(revoked.unspentPoints).toBe(8);

    const row = await db.select().from(casts).where(eq(casts.id, firstCast.id)).get();
    expect(row?.status).toBe("revoked");
    expect(row?.revokedAt).toBeInstanceOf(Date);
    expect(await computeUnspentPoints(db, "u1")).toBe(8);

    await expect(revokePointsFor(db, "u1", firstCast.id)).rejects.toThrow(/no longer be revoked/);
  });

  it("withdraws carried casts without refunding budget", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createGame(db, "g2");
    createRound(db, "r1", "open");
    insertCast(db, { id: "cCarried", userId: "u1", gameId: "g1", roundId: "r1", points: 4, carried: true });
    insertCast(db, { id: "cFresh", userId: "u1", gameId: "g2", roundId: "r1", points: 2 });

    expect(await getUnspentPoints(db, "u1")).toBe(8);
    expect((await revokePointsFor(db, "u1", "cCarried")).unspentPoints).toBe(8);
    expect((await db.select().from(casts).where(eq(casts.id, "cCarried")).get())?.status).toBe("revoked");

    expect((await getRoundStateFor(db, "u1")).ranked.find((game) => game.id === "g1")?.score).toBe(0);
    expect((await revokePointsFor(db, "u1", "cFresh")).unspentPoints).toBe(10);
  });

  it("rejects other members' casts, consumed casts and revokes while picking", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createUser(db, "u2", "Sam");
    createGame(db, "g1");
    createGame(db, "g2");
    createRound(db, "r1", "open");
    insertCast(db, { id: "cU1", userId: "u1", gameId: "g1", roundId: "r1", points: 2 });
    insertCast(db, { id: "cConsumed", userId: "u1", gameId: "g2", roundId: "r1", points: 2, status: "consumed" });

    await expect(revokePointsFor(db, "u2", "cU1")).rejects.toThrow(/Cast not found/);
    await expect(revokePointsFor(db, "u1", "missing")).rejects.toThrow(/Cast not found/);
    await expect(revokePointsFor(db, "u1", "cConsumed")).rejects.toThrow(/no longer be revoked/);
    expect((await db.select().from(casts).where(eq(casts.id, "cU1")).get())?.status).toBe("active");

    await closeRound(db, "finish");
    await expect(revokePointsFor(db, "u1", "cU1")).rejects.toThrow(/Voting is closed/);
    expect((await db.select().from(casts).where(eq(casts.id, "cU1")).get())?.status).toBe("active");
  });
});

describe("uncastPointFor", () => {
  it("removes one fresh point at a time and refunds the budget", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");

    await castPointsFor(db, "u1", "g1", 3);
    expect((await uncastPointFor(db, "u1", "g1")).unspentPoints).toBe(8);
    expect((await uncastPointFor(db, "u1", "g1")).unspentPoints).toBe(9);
    expect((await uncastPointFor(db, "u1", "g1")).unspentPoints).toBe(10);

    const rows = await db.select().from(casts).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("revoked");
    expect(rows[0]?.revokedAt).toBeInstanceOf(Date);
    await expect(uncastPointFor(db, "u1", "g1")).rejects.toThrow(/no points on this game/);
  });

  it("reduces carried points without refunding budget", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");
    insertCast(db, { id: "cCarried", userId: "u1", gameId: "g1", roundId: "r1", points: 2, carried: true });

    expect((await uncastPointFor(db, "u1", "g1")).unspentPoints).toBe(10);
    expect((await db.select().from(casts).where(eq(casts.id, "cCarried")).get())?.points).toBe(1);
    expect((await uncastPointFor(db, "u1", "g1")).unspentPoints).toBe(10);
    expect((await db.select().from(casts).where(eq(casts.id, "cCarried")).get())?.status).toBe("revoked");
  });

  it("prefers reducing fresh casts before carried ones", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");
    insertCast(db, { id: "cCarried", userId: "u1", gameId: "g1", roundId: "r1", points: 3, carried: true });
    insertCast(db, { id: "cFresh", userId: "u1", gameId: "g1", roundId: "r1", points: 1 });

    expect((await uncastPointFor(db, "u1", "g1")).unspentPoints).toBe(10);
    expect((await db.select().from(casts).where(eq(casts.id, "cFresh")).get())?.status).toBe("revoked");
    expect((await db.select().from(casts).where(eq(casts.id, "cCarried")).get())?.points).toBe(3);
  });
});

describe("getRoundStateFor", () => {
  it("opens a round lazily and ranks backlog games with vote and flag summaries", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createUser(db, "u2", "Sam");
    createGame(db, "gLow", {
      title: "Low",
      createdAt: atMinutes(1),
    });
    createGame(db, "gHigh", {
      title: "High",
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

    const state = await getRoundStateFor(db, "u1");
    expect(state.round).toEqual({
      id: "r1",
      status: "open",
      openedAt: "2026-01-10T12:00:00.000Z",
      unspentPoints: 8,
    });
    expect("standings" in state.round).toBe(false);
    expect(state.ranked).toEqual([
      {
        id: "gHigh",
        title: "High",
        status: "backlog",
        pitch: "Great pitch",
        trailerYoutubeId: "abcdefghijk",
        createdAt: "2026-01-10T12:02:00.000Z",
        rawgSlug: null,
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
        status: "backlog",
        pitch: "",
        trailerYoutubeId: null,
        createdAt: "2026-01-10T12:01:00.000Z",
        rawgSlug: null,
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
