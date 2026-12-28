import { describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { casts, games, rounds, vetoes } from "../../src/server/db/schema";
import {
  closeOpenRound,
  confirmPick,
  ensureOpenRound,
} from "../../src/server/voting/rounds";
import {
  castPointsFor,
  flagGameFor,
} from "../../src/server/voting/service";
import {
  createGame,
  createRound,
  createUser,
  insertCast,
  insertFlag,
} from "./helpers";

function messages(results: PromiseSettledResult<unknown>[]): string[] {
  return results
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map((result) =>
      result.reason instanceof Error ? result.reason.message : String(result.reason),
    );
}

describe("voting concurrency guards", () => {
  it("lets only one of two casts land when together they exceed the budget", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gA");
    createGame(db, "gB");
    createGame(db, "gC");
    createRound(db, "r1", "open");
    insertCast(db, {
      id: "cBase",
      userId: "u1",
      gameId: "gC",
      roundId: "r1",
      points: 2,
    });

    const results = await Promise.allSettled([
      castPointsFor(db, "u1", "gA", 5),
      castPointsFor(db, "u1", "gB", 4),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = messages(results);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatch(/only have \d+ points left this round/);

    const active = await db
      .select()
      .from(casts)
      .where(and(eq(casts.userId, "u1"), eq(casts.status, "active")))
      .all();
    expect(active).toHaveLength(2);
    const freshTotal = active
      .filter((cast) => !cast.carried)
      .reduce((total, cast) => total + cast.points, 0);
    expect(freshTotal).toBeLessThanOrEqual(10);
  });

  it("lets only one of two casts land when together they exceed the per-game cap", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");

    const results = await Promise.allSettled([
      castPointsFor(db, "u1", "g1", 3),
      castPointsFor(db, "u1", "g1", 3),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = messages(results);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatch(/at most 5 points on a game/);

    const active = await db
      .select()
      .from(casts)
      .where(and(eq(casts.userId, "u1"), eq(casts.gameId, "g1"), eq(casts.status, "active")))
      .all();
    expect(active).toHaveLength(1);
    expect(active[0]?.points).toBe(3);
  });

  it("rejects the second flag when two concurrent flags race for the last slot", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createGame(db, "g2");
    createGame(db, "g3");
    createGame(db, "g4");
    insertFlag(db, "g1", "u1");

    const results = await Promise.allSettled([
      flagGameFor(db, "u1", "g2"),
      flagGameFor(db, "u1", "g3"),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = messages(results);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatch(/at most 2 games at a time/);

    expect(
      await db.select().from(vetoes).where(eq(vetoes.userId, "u1")).all(),
    ).toHaveLength(2);
    await expect(flagGameFor(db, "u1", "g4")).rejects.toThrow(/at most 2 games/);
  });

  it("closeOpenRound is idempotent under a double close and snapshots once", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createGame(db, "g2");
    createRound(db, "r1", "open");
    insertCast(db, { id: "c1", userId: "u1", gameId: "g1", roundId: "r1", points: 4 });
    insertCast(db, { id: "c2", userId: "u1", gameId: "g2", roundId: "r1", points: 2 });

    const results = await Promise.all([
      closeOpenRound(db, { reason: "finish" }),
      closeOpenRound(db, { reason: "finish" }),
    ]);

    expect(results.filter((result) => result.roundId === "r1")).toHaveLength(1);
    expect(results.filter((result) => result.roundId === null)).toHaveLength(1);

    const allRounds = await db.select().from(rounds).all();
    expect(allRounds).toHaveLength(1);
    expect(allRounds[0]).toMatchObject({ id: "r1", status: "picking" });
    expect(JSON.parse(allRounds[0]?.standingsJson ?? "[]")).toEqual([
      { gameId: "g1", score: 4, flagCount: 0 },
      { gameId: "g2", score: 2, flagCount: 0 },
    ]);

    expect(await closeOpenRound(db, { reason: "finish" })).toEqual({ roundId: null });
  });

  it("confirmPick twice never double-halves casts", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gWinner");
    createGame(db, "gOther");
    createRound(db, "r1", "open");
    insertCast(db, {
      id: "cWinner",
      userId: "u1",
      gameId: "gWinner",
      roundId: "r1",
      points: 2,
    });
    insertCast(db, {
      id: "cOther",
      userId: "u1",
      gameId: "gOther",
      roundId: "r1",
      points: 3,
    });
    await closeOpenRound(db, { reason: "finish" });

    const results = await Promise.allSettled([
      confirmPick(db, "gWinner"),
      confirmPick(db, "gWinner"),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = messages(results);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatch(/no round is waiting for a pick/i);

    const doneRounds = await db
      .select()
      .from(rounds)
      .where(eq(rounds.status, "done"))
      .all();
    expect(doneRounds).toHaveLength(1);
    expect(doneRounds[0]?.winnerGameId).toBe("gWinner");
    const openRounds = await db
      .select()
      .from(rounds)
      .where(eq(rounds.status, "open"))
      .all();
    expect(openRounds).toHaveLength(1);

    const winnerCast = await db
      .select()
      .from(casts)
      .where(eq(casts.id, "cWinner"))
      .get();
    expect(winnerCast?.status).toBe("consumed");

    const otherCast = await db
      .select()
      .from(casts)
      .where(eq(casts.id, "cOther"))
      .get();
    expect(otherCast).toMatchObject({
      points: 1,
      carried: true,
      roundId: openRounds[0]?.id,
      status: "active",
    });
    expect(
      await db
        .select()
        .from(games)
        .where(eq(games.id, "gWinner"))
        .get(),
    ).toMatchObject({ status: "playing" });
  });

  it("leaves exactly one playing game when two different picks are confirmed concurrently", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gA");
    createGame(db, "gB");
    createRound(db, "r1", "open");
    insertCast(db, { id: "cA", userId: "u1", gameId: "gA", roundId: "r1", points: 2 });
    insertCast(db, { id: "cB", userId: "u1", gameId: "gB", roundId: "r1", points: 3 });
    await closeOpenRound(db, { reason: "finish" });

    const results = await Promise.allSettled([
      confirmPick(db, "gA"),
      confirmPick(db, "gB"),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = messages(results);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatch(/no round is waiting for a pick/i);

    const playing = await db
      .select()
      .from(games)
      .where(eq(games.status, "playing"))
      .all();
    expect(playing).toHaveLength(1);
    expect(["gA", "gB"]).toContain(playing[0]?.id);

    const doneRounds = await db
      .select()
      .from(rounds)
      .where(eq(rounds.status, "done"))
      .all();
    expect(doneRounds).toHaveLength(1);
    const openRounds = await db
      .select()
      .from(rounds)
      .where(eq(rounds.status, "open"))
      .all();
    expect(openRounds).toHaveLength(1);
  });

  it("two concurrent ensureOpenRound calls create exactly one open round", async () => {
    const db = createTestDb();
    const [first, second] = await Promise.all([
      ensureOpenRound(db),
      ensureOpenRound(db),
    ]);

    expect(first.id).toBe(second.id);
    const allRounds = await db.select().from(rounds).all();
    expect(allRounds).toHaveLength(1);
    expect(allRounds[0]).toMatchObject({ id: first.id, status: "open" });
  });
});
