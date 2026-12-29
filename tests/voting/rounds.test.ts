import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { casts, games, rounds } from "../../src/server/db/schema";
import {
  closeRound,
  confirmPick,
  ensureOpenRound,
  forceCloseRoundFor,
  preSelectedGameId,
} from "../../src/server/voting/rounds";
import { getRoundStateFor } from "../../src/server/voting/service";
import { getUnspentPoints } from "../../src/server/voting/rounds";
import {
  atMinutes,
  createGame,
  createRound,
  createUser,
  insertCast,
  insertFlag,
} from "./helpers";

describe("ensureOpenRound", () => {
  it("bootstraps one open round and reuses it", async () => {
    const db = createTestDb();
    const first = await ensureOpenRound(db);
    expect(first.status).toBe("open");
    expect(first.openedAt).toBeInstanceOf(Date);
    const second = await ensureOpenRound(db);
    expect(second.id).toBe(first.id);
    expect(await db.select().from(rounds).all()).toHaveLength(1);
  });
});

describe("closeRound", () => {
  it("freezes the round and snapshots sorted standings with flag counts", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex", true);
    createUser(db, "u2", "Sam");
    createGame(db, "gLateTie", { createdAt: atMinutes(2) });
    createGame(db, "gEarlyTie", { createdAt: atMinutes(1) });
    createGame(db, "gTop", { createdAt: atMinutes(5) });
    createGame(db, "gZero", { createdAt: atMinutes(3) });
    createGame(db, "gPlaying", { status: "playing", createdAt: atMinutes(0) });
    createGame(db, "gFinished", { status: "finished", createdAt: atMinutes(0) });
    createRound(db, "r1", "open");

    insertCast(db, { id: "c1", userId: "u1", gameId: "gTop", roundId: "r1", points: 5 });
    insertCast(db, { id: "c2", userId: "u2", gameId: "gTop", roundId: "r1", points: 2, carried: true });
    insertCast(db, { id: "c3", userId: "u1", gameId: "gLateTie", roundId: "r1", points: 4 });
    insertCast(db, { id: "c4", userId: "u1", gameId: "gEarlyTie", roundId: "r1", points: 4 });
    insertCast(db, { id: "c5", userId: "u1", gameId: "gZero", roundId: "r1", points: 3, status: "revoked" });
    insertCast(db, { id: "c6", userId: "u1", gameId: "gTop", roundId: "r1", points: 9, status: "consumed" });
    insertCast(db, { id: "c7", userId: "u1", gameId: "gPlaying", roundId: "r1", points: 6 });
    insertFlag(db, "gTop", "u1");
    insertFlag(db, "gTop", "u2");
    insertFlag(db, "gEarlyTie", "u2");

    const closed = await closeRound(db, "finish");
    expect(closed).not.toBeNull();
    expect(closed?.roundId).toBe("r1");
    expect(closed?.standings).toEqual([
      { gameId: "gTop", score: 7, flagCount: 2 },
      { gameId: "gEarlyTie", score: 4, flagCount: 1 },
      { gameId: "gLateTie", score: 4, flagCount: 0 },
      { gameId: "gZero", score: 0, flagCount: 0 },
    ]);

    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(round?.status).toBe("picking");
    expect(round?.closedReason).toBe("finish");
    expect(round?.triggeredBy).toBeNull();
    expect(round?.closedAt).toBeInstanceOf(Date);
    expect(JSON.parse(round?.standingsJson ?? "[]")).toEqual(closed?.standings);

    const activeAfter = await db
      .select()
      .from(casts)
      .where(eq(casts.status, "active"))
      .all();
    expect(activeAfter).toHaveLength(5);
    expect(activeAfter.every((cast) => cast.roundId === "r1")).toBe(true);
    expect(activeAfter.every((cast) => cast.carried === (cast.id === "c2"))).toBe(true);

    expect((await getRoundStateFor(db, "u1")).round).toMatchObject({
      id: "r1",
      status: "picking",
      standings: closed?.standings,
    });
  });

  it("records the admin and forced reason", async () => {
    const db = createTestDb();
    createGame(db, "g1");
    createRound(db, "r1", "open");
    await closeRound(db, "forced", "admin-1");
    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(round?.status).toBe("picking");
    expect(round?.closedReason).toBe("forced");
    expect(round?.triggeredBy).toBe("admin-1");
  });

  it("does nothing when there is no open round", async () => {
    const db = createTestDb();
    createGame(db, "g1");
    expect(await closeRound(db, "finish")).toBeNull();
    expect(await db.select().from(rounds).all()).toHaveLength(0);
    createRound(db, "rPick", "picking");
    expect(await closeRound(db, "forced", "admin-1")).toBeNull();
    expect(await db.select().from(rounds).all()).toHaveLength(1);
  });
});

describe("forceCloseRoundFor", () => {
  it("rejects the forced close while a game is playing", async () => {
    const db = createTestDb();
    createUser(db, "admin-1", "Alex", true);
    createGame(db, "gBacklog");
    createGame(db, "gPlaying", { status: "playing" });
    createRound(db, "r1", "open");

    await expect(forceCloseRoundFor(db, "admin-1")).rejects.toThrow(
      "Another game is already playing. Finish it before picking the next game.",
    );

    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(round?.status).toBe("open");
    expect(round?.closedReason).toBeNull();
    expect(round?.standingsJson).toBeNull();
  });

  it("freezes the round with the forced reason when no game is playing", async () => {
    const db = createTestDb();
    createUser(db, "admin-1", "Alex", true);
    createUser(db, "u2", "Sam");
    createGame(db, "g1", { createdAt: atMinutes(1) });
    createGame(db, "g2", { createdAt: atMinutes(2) });
    createGame(db, "gFinished", { status: "finished" });
    createRound(db, "r1", "open");
    insertCast(db, { id: "c1", userId: "u2", gameId: "g2", roundId: "r1", points: 3 });

    expect(await forceCloseRoundFor(db, "admin-1")).toEqual({ roundId: "r1" });

    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(round?.status).toBe("picking");
    expect(round?.closedReason).toBe("forced");
    expect(round?.triggeredBy).toBe("admin-1");
    expect(round?.closedAt).toBeInstanceOf(Date);
    expect(JSON.parse(round?.standingsJson ?? "[]")).toEqual([
      { gameId: "g2", score: 3, flagCount: 0 },
      { gameId: "g1", score: 0, flagCount: 0 },
    ]);
  });
});

describe("preSelectedGameId", () => {
  it("picks the top eligible game from the frozen standings", async () => {
    const db = createTestDb();
    createGame(db, "gBlocked", { createdAt: atMinutes(0) });
    createGame(db, "gEligible", { createdAt: atMinutes(1) });
    createGame(db, "gLow", { createdAt: atMinutes(2) });
    createRound(db, "r1", "open");
    insertCast(db, { id: "c1", userId: "u1", gameId: "gBlocked", roundId: "r1", points: 5 });
    insertCast(db, { id: "c2", userId: "u2", gameId: "gBlocked", roundId: "r1", points: 1 });
    insertCast(db, { id: "c3", userId: "u1", gameId: "gEligible", roundId: "r1", points: 4 });
    insertCast(db, { id: "c4", userId: "u1", gameId: "gLow", roundId: "r1", points: 1 });
    insertFlag(db, "gBlocked", "u1");
    insertFlag(db, "gBlocked", "u2");
    insertFlag(db, "gEligible", "u1");

    await closeRound(db, "finish");
    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(await preSelectedGameId(db, round!)).toBe("gEligible");
  });

  it("returns null when every standing game is blocked", async () => {
    const db = createTestDb();
    createGame(db, "g1");
    createRound(
      db,
      "r1",
      "picking",
      { standingsJson: JSON.stringify([{ gameId: "g1", score: 4, flagCount: 2 }]) },
    );
    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(await preSelectedGameId(db, round!)).toBeNull();
  });
});

describe("confirmPick", () => {
  async function seedPickingRound(db: ReturnType<typeof createTestDb>) {
    createUser(db, "u1", "Alex", true);
    createUser(db, "u2", "Sam");
    createUser(db, "u3", "Jo");
    createGame(db, "gBlocked", { createdAt: atMinutes(0) });
    createGame(db, "gEligible", { createdAt: atMinutes(1) });
    createGame(db, "gOdd", { createdAt: atMinutes(2) });
    createGame(db, "gCarried", { createdAt: atMinutes(3) });
    createGame(db, "gOne", { createdAt: atMinutes(4) });
    createRound(db, "r1", "open");

    insertCast(db, { id: "cBlock1", userId: "u1", gameId: "gBlocked", roundId: "r1", points: 4 });
    insertCast(db, { id: "cBlock2", userId: "u1", gameId: "gBlocked", roundId: "r1", points: 2 });
    insertCast(db, { id: "cBlock3", userId: "u2", gameId: "gBlocked", roundId: "r1", points: 1 });
    insertCast(db, { id: "cElig1", userId: "u1", gameId: "gEligible", roundId: "r1", points: 4 });
    insertCast(db, { id: "cElig2", userId: "u2", gameId: "gEligible", roundId: "r1", points: 2 });
    insertCast(db, {
      id: "cOdd",
      userId: "u1",
      gameId: "gOdd",
      roundId: "r1",
      points: 5,
      castAt: atMinutes(30),
    });
    insertCast(db, { id: "cCarried", userId: "u2", gameId: "gCarried", roundId: "r1", points: 3, carried: true, castAt: atMinutes(10) });
    insertCast(db, { id: "cCarriedFresh", userId: "u1", gameId: "gCarried", roundId: "r1", points: 1 });
    insertCast(db, { id: "cOne", userId: "u2", gameId: "gOne", roundId: "r1", points: 1 });
    insertCast(db, { id: "cRevoked", userId: "u1", gameId: "gOne", roundId: "r1", points: 4, status: "revoked" });
    insertCast(db, { id: "cConsumed", userId: "u1", gameId: "gCarried", roundId: "r1", points: 2, status: "consumed" });
    insertFlag(db, "gBlocked", "u1");
    insertFlag(db, "gBlocked", "u2");
    insertFlag(db, "gEligible", "u1");

    await closeRound(db, "finish");
  }

  it("consumes winner casts, halves the rest, deletes zeros, re-points carried rows and opens a fresh round", async () => {
    const db = createTestDb();
    await seedPickingRound(db);

    const roundBeforePick = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(await preSelectedGameId(db, roundBeforePick!)).toBe("gEligible");

    const result = await confirmPick(db, "gEligible");
    expect(result.winnerGameId).toBe("gEligible");
    expect(result.newRoundId).not.toBe("r1");

    const winner = await db.select().from(games).where(eq(games.id, "gEligible")).get();
    expect(winner?.status).toBe("playing");
    expect(winner?.startedAt).toBeInstanceOf(Date);
    expect(winner?.decidedAt).toBeInstanceOf(Date);
    const otherGame = await db.select().from(games).where(eq(games.id, "gOdd")).get();
    expect(otherGame?.status).toBe("backlog");

    const oldRound = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(oldRound?.status).toBe("done");
    expect(oldRound?.winnerGameId).toBe("gEligible");
    const newRound = await db.select().from(rounds).where(eq(rounds.id, result.newRoundId)).get();
    expect(newRound?.status).toBe("open");
    expect(newRound?.openedAt).toBeInstanceOf(Date);

    const allCasts = await db.select().from(casts).all();
    const byId = new Map(allCasts.map((cast) => [cast.id, cast]));

    for (const winnerCastId of ["cElig1", "cElig2"]) {
      const cast = byId.get(winnerCastId);
      expect(cast?.status).toBe("consumed");
      expect(cast?.consumedAt).toBeInstanceOf(Date);
      expect(cast?.roundId).toBe("r1");
    }
    expect(byId.get("cElig1")?.points).toBe(4);
    expect(byId.get("cElig2")?.points).toBe(2);

    expect(byId.get("cBlock1")).toMatchObject({ points: 2, carried: true, roundId: result.newRoundId, status: "active" });
    expect(byId.get("cBlock2")).toMatchObject({ points: 1, carried: true, roundId: result.newRoundId, status: "active" });
    expect(byId.has("cBlock3")).toBe(false);
    expect(byId.get("cOdd")).toMatchObject({ points: 2, carried: true, roundId: result.newRoundId, status: "active" });
    expect(byId.get("cOdd")?.castAt.getTime()).toBe(atMinutes(30).getTime());
    expect(byId.get("cCarried")).toMatchObject({ points: 1, carried: true, roundId: result.newRoundId, status: "active" });
    expect(byId.get("cCarried")?.castAt.getTime()).toBe(atMinutes(10).getTime());
    expect(byId.has("cCarriedFresh")).toBe(false);
    expect(byId.has("cOne")).toBe(false);

    expect(byId.get("cRevoked")).toMatchObject({ status: "revoked", points: 4, roundId: "r1" });
    expect(byId.get("cConsumed")).toMatchObject({ status: "consumed", points: 2, roundId: "r1" });

    expect(await getUnspentPoints(db, "u1")).toBe(10);
    expect(await getUnspentPoints(db, "u2")).toBe(10);
    expect(await getUnspentPoints(db, "u3")).toBe(10);

    const state = await getRoundStateFor(db, "u1");
    expect(state.round).toEqual({
      id: result.newRoundId,
      status: "open",
      openedAt: expect.any(String),
      unspentPoints: 10,
    });
    expect(state.ranked.map((game) => [game.id, game.score])).toEqual([
      ["gBlocked", 3],
      ["gOdd", 2],
      ["gCarried", 1],
      ["gOne", 0],
    ]);
  });

  it("allows confirming a blocked game as a deliberate override", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex", true);
    createUser(db, "u2", "Sam");
    createGame(db, "gBlocked", { createdAt: atMinutes(0) });
    createGame(db, "gEligible", { createdAt: atMinutes(1) });
    createRound(db, "r1", "open");
    insertCast(db, { id: "c1", userId: "u1", gameId: "gBlocked", roundId: "r1", points: 5 });
    insertCast(db, { id: "c2", userId: "u2", gameId: "gEligible", roundId: "r1", points: 3 });
    insertFlag(db, "gBlocked", "u1");
    insertFlag(db, "gBlocked", "u2");
    await closeRound(db, "forced", "u1");

    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(await preSelectedGameId(db, round!)).toBe("gEligible");

    const result = await confirmPick(db, "gBlocked");
    expect(result.winnerGameId).toBe("gBlocked");
    expect((await db.select().from(games).where(eq(games.id, "gBlocked")).get())?.status).toBe("playing");
    expect((await db.select().from(casts).where(eq(casts.id, "c1")).get())?.status).toBe("consumed");
    expect(await db.select().from(casts).where(eq(casts.id, "c2")).get()).toMatchObject({
      points: 1,
      carried: true,
      roundId: result.newRoundId,
      status: "active",
    });
  });

  it("rejects non-backlog games, unknown games and missing picking rounds atomically", async () => {
    const db = createTestDb();
    createGame(db, "gBacklog");
    createGame(db, "gFinished", { status: "finished" });
    createRound(db, "r1", "open");
    insertCast(db, { id: "c1", userId: "u1", gameId: "gBacklog", roundId: "r1", points: 4 });

    await expect(confirmPick(db, "gBacklog")).rejects.toThrow(/No round is waiting/);

    await closeRound(db, "finish");
    await expect(confirmPick(db, "gFinished")).rejects.toThrow(/Only backlog games/);
    await expect(confirmPick(db, "missing")).rejects.toThrow(/Game not found/);

    expect(await db.select().from(rounds).all()).toHaveLength(1);
    expect((await db.select().from(rounds).where(eq(rounds.id, "r1")).get())?.status).toBe("picking");
    expect((await db.select().from(games).where(eq(games.id, "gBacklog")).get())?.status).toBe("backlog");
    expect((await db.select().from(casts).where(eq(casts.id, "c1")).get())?.status).toBe("active");

    await confirmPick(db, "gBacklog");
    await expect(confirmPick(db, "gFinished")).rejects.toThrow(/No round is waiting/);
  });

  it("rejects the pick while another game is already playing and leaves the round picking", async () => {
    const db = createTestDb();
    createGame(db, "gPlaying", { status: "playing" });
    createGame(db, "gBacklog");
    createRound(db, "r1", "open");
    insertCast(db, { id: "c1", userId: "u1", gameId: "gBacklog", roundId: "r1", points: 4 });
    await closeRound(db, "finish");

    await expect(confirmPick(db, "gBacklog")).rejects.toThrow(
      /Another game is already playing\. Finish it before picking the next game\./,
    );

    expect((await db.select().from(rounds).where(eq(rounds.id, "r1")).get())?.status).toBe("picking");
    expect((await db.select().from(games).where(eq(games.id, "gBacklog")).get())?.status).toBe("backlog");
    expect((await db.select().from(casts).where(eq(casts.id, "c1")).get())?.status).toBe("active");
  });
});
