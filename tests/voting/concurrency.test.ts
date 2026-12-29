import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { games, rounds, vetoes, votes } from "../../src/server/db/schema";
import {
  closeOpenRound,
  confirmPick,
  ensureOpenRound,
} from "../../src/server/voting/rounds";
import {
  flagGameFor,
  setVoteFor,
} from "../../src/server/voting/service";
import {
  createGame,
  createRound,
  createUser,
  insertFlag,
  insertVote,
} from "./helpers";

function messages(results: PromiseSettledResult<unknown>[]): string[] {
  return results
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map((result) =>
      result.reason instanceof Error ? result.reason.message : String(result.reason),
    );
}

describe("voting concurrency guards", () => {
  it("lets only one of two concurrent loves land when one slot is left", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gBase");
    createGame(db, "gA");
    createGame(db, "gB");
    createRound(db, "r1", "open");
    insertVote(db, { id: "vBase", userId: "u1", gameId: "gBase", roundId: "r1", level: "love" });

    const results = await Promise.allSettled([
      setVoteFor(db, "u1", "gA", "love"),
      setVoteFor(db, "u1", "gB", "love"),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = messages(results);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatch(/at most 2 games per round/);

    const myLoves = await db
      .select()
      .from(votes)
      .where(eq(votes.userId, "u1"))
      .all();
    const loveRows = myLoves.filter((vote) => vote.level === "love");
    expect(loveRows).toHaveLength(2);
  });

  it("keeps exactly one vote row when ok and love race on the same game", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");

    const results = await Promise.allSettled([
      setVoteFor(db, "u1", "g1", "ok"),
      setVoteFor(db, "u1", "g1", "love"),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    const rows = await db.select().from(votes).all();
    expect(rows).toHaveLength(1);
    expect(["ok", "love"]).toContain(rows[0]?.level);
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
    insertVote(db, { id: "v1", userId: "u1", gameId: "g1", roundId: "r1", level: "love" });
    insertVote(db, { id: "v2", userId: "u1", gameId: "g2", roundId: "r1", level: "ok" });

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
      { gameId: "g1", score: 2, flagCount: 0, loves: 1, oks: 0, heat: 0 },
      { gameId: "g2", score: 1, flagCount: 0, loves: 0, oks: 1, heat: 0 },
    ]);

    expect(await closeOpenRound(db, { reason: "finish" })).toEqual({ roundId: null });
  });

  it("confirmPick twice never double-applies heat", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gWinner");
    createGame(db, "gOther");
    createRound(db, "r1", "open");
    insertVote(db, { id: "vWinner", userId: "u1", gameId: "gWinner", roundId: "r1", level: "love" });
    insertVote(db, { id: "vOther", userId: "u1", gameId: "gOther", roundId: "r1", level: "love" });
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

    expect(await db.select().from(votes).all()).toHaveLength(0);
    expect(
      await db.select().from(games).where(eq(games.id, "gWinner")).get(),
    ).toMatchObject({ status: "playing", heat: 0 });
    expect(
      (await db.select().from(games).where(eq(games.id, "gOther")).get())?.heat,
    ).toBe(1);
  });

  it("leaves exactly one playing game when two different picks are confirmed concurrently", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gA");
    createGame(db, "gB");
    createRound(db, "r1", "open");
    insertVote(db, { id: "vA", userId: "u1", gameId: "gA", roundId: "r1", level: "ok" });
    insertVote(db, { id: "vB", userId: "u1", gameId: "gB", roundId: "r1", level: "ok" });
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
