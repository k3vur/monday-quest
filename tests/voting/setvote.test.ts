import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { LOVE_WEIGHT } from "../../src/lib/config";
import { rounds, votes } from "../../src/server/db/schema";
import { closeRound, getLovesLeft } from "../../src/server/voting/rounds";
import {
  getRoundStateFor,
  setVoteFor,
} from "../../src/server/voting/service";
import { computeLovesLeft } from "../../src/server/auth/users";
import {
  createGame,
  createRound,
  createUser,
  insertFlag,
  insertVote,
} from "./helpers";

describe("setVoteFor", () => {
  it("opens a round lazily and returns the remaining loves", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");

    const first = await setVoteFor(db, "u1", "g1", "love");
    expect(first.lovesLeft).toBe(1);
    const openRounds = await db.select().from(rounds).all();
    expect(openRounds).toHaveLength(1);
    expect(openRounds[0]?.status).toBe("open");

    const rows = await db.select().from(votes).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.level).toBe("love");
    expect(rows[0]?.roundId).toBe(openRounds[0]?.id);
    expect(await computeLovesLeft(db, "u1")).toBe(1);
  });

  it("is idempotent when re-setting the same level", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");

    await setVoteFor(db, "u1", "g1", "ok");
    const again = await setVoteFor(db, "u1", "g1", "ok");
    expect(again.lovesLeft).toBe(2);

    const rows = await db.select().from(votes).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.level).toBe("ok");
  });

  it("changes level in place, keeping a single row", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");

    await setVoteFor(db, "u1", "g1", "ok");
    const toLove = await setVoteFor(db, "u1", "g1", "love");
    expect(toLove.lovesLeft).toBe(1);
    await setVoteFor(db, "u1", "g1", "ok");

    const rows = await db.select().from(votes).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.level).toBe("ok");
  });

  it("removes my vote with none and tolerates none when there is no vote", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createGame(db, "g2");
    createRound(db, "r1", "open");

    const noop = await setVoteFor(db, "u1", "g1", "none");
    expect(noop.lovesLeft).toBe(2);
    expect(await db.select().from(votes).all()).toHaveLength(0);

    await setVoteFor(db, "u1", "g1", "love");
    const removed = await setVoteFor(db, "u1", "g1", "none");
    expect(removed.lovesLeft).toBe(2);
    expect(await db.select().from(votes).all()).toHaveLength(0);
  });

  it("enforces the per-round love limit and frees the slot on removal", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gA");
    createGame(db, "gB");
    createGame(db, "gC");
    createRound(db, "r1", "open");

    await setVoteFor(db, "u1", "gA", "love");
    await setVoteFor(db, "u1", "gB", "love");
    await expect(setVoteFor(db, "u1", "gC", "love")).rejects.toThrow(
      /at most 2 games per round/,
    );
    expect(
      (await db.select().from(votes).where(eq(votes.gameId, "gC")).all()),
    ).toHaveLength(0);

    await setVoteFor(db, "u1", "gB", "none");
    const third = await setVoteFor(db, "u1", "gC", "love");
    expect(third.lovesLeft).toBe(0);
  });

  it("rejects votes on non-backlog games", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gPlaying", { status: "playing" });
    createGame(db, "gFinished", { status: "finished" });

    for (const gameId of ["gPlaying", "gFinished"]) {
      await expect(setVoteFor(db, "u1", gameId, "ok")).rejects.toThrow(
        /Only backlog games/,
      );
      await expect(setVoteFor(db, "u1", gameId, "love")).rejects.toThrow(
        /Only backlog games/,
      );
    }
    expect(await db.select().from(votes).all()).toHaveLength(0);
    expect(await db.select().from(rounds).all()).toHaveLength(0);
  });

  it("rejects votes while the round is picking", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "r1", "open");
    await closeRound(db, "finish");

    await expect(setVoteFor(db, "u1", "g1", "ok")).rejects.toThrow(
      /Voting is closed/,
    );
    await expect(setVoteFor(db, "u1", "g1", "none")).rejects.toThrow(
      /Voting is closed/,
    );
    expect(await db.select().from(votes).all()).toHaveLength(0);
    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(round?.status).toBe("picking");
  });

  it("throws for unknown games", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    await expect(setVoteFor(db, "u1", "missing", "ok")).rejects.toThrow(
      /Game not found/,
    );
  });
});

describe("getRoundStateFor", () => {
  it("exposes lovesLeft, per-game vote components, heat and my vote", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createUser(db, "u2", "Sam");
    createGame(db, "gHot", { heat: 2 });
    createGame(db, "gCold");
    createRound(db, "r1", "open");
    insertVote(db, { id: "v1", userId: "u1", gameId: "gHot", roundId: "r1", level: "love" });
    insertVote(db, { id: "v2", userId: "u2", gameId: "gHot", roundId: "r1", level: "ok" });
    insertVote(db, { id: "v3", userId: "u2", gameId: "gCold", roundId: "r1", level: "ok" });
    insertFlag(db, "gCold", "u1");

    const state = await getRoundStateFor(db, "u1");
    expect(state.round).toMatchObject({
      id: "r1",
      status: "open",
      lovesLeft: 1,
      myFlags: 1,
    });

    const hot = state.ranked.find((game) => game.id === "gHot");
    expect(hot).toMatchObject({
      score: LOVE_WEIGHT * 1 + 1 + 2,
      loves: 1,
      oks: 1,
      heat: 2,
      myVote: "love",
    });
    const cold = state.ranked.find((game) => game.id === "gCold");
    expect(cold).toMatchObject({
      score: 1,
      loves: 0,
      oks: 1,
      heat: 0,
      myVote: null,
    });
  });

  it("scopes votes to the current round only", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");
    createRound(db, "rOld", "done");
    createRound(db, "r1", "open");
    insertVote(db, { id: "vOld", userId: "u1", gameId: "g1", roundId: "rOld", level: "love" });

    const state = await getRoundStateFor(db, "u1");
    expect(state.round.lovesLeft).toBe(2);
    expect(state.ranked.find((game) => game.id === "g1")).toMatchObject({
      score: 0,
      loves: 0,
      oks: 0,
      myVote: null,
    });
  });

  it("returns the full love limit from getLovesLeft when no round exists yet", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    expect(await getLovesLeft(db, "u1")).toBe(2);
  });
});
