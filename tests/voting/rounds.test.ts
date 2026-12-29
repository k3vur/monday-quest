import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { games, rounds, votes } from "../../src/server/db/schema";
import {
  closeRound,
  confirmPick,
  ensureOpenRound,
  forceCloseRoundFor,
  parseStandings,
  preSelectedGameId,
} from "../../src/server/voting/rounds";
import { getRoundStateFor, setVoteFor } from "../../src/server/voting/service";
import {
  atMinutes,
  createGame,
  createRound,
  createUser,
  insertFlag,
  insertVote,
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
  it("freezes the round and snapshots sorted standings with vote components and heat", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex", true);
    createUser(db, "u2", "Sam");
    createGame(db, "gLateTie", { createdAt: atMinutes(2) });
    createGame(db, "gEarlyTie", { createdAt: atMinutes(1) });
    createGame(db, "gTop", { createdAt: atMinutes(5), heat: 1 });
    createGame(db, "gZero", { createdAt: atMinutes(3) });
    createGame(db, "gPlaying", { status: "playing", createdAt: atMinutes(0) });
    createGame(db, "gFinished", { status: "finished", createdAt: atMinutes(0) });
    createRound(db, "r1", "open");

    insertVote(db, { id: "v1", userId: "u1", gameId: "gTop", roundId: "r1", level: "love" });
    insertVote(db, { id: "v2", userId: "u2", gameId: "gTop", roundId: "r1", level: "ok" });
    insertVote(db, { id: "v3", userId: "u1", gameId: "gLateTie", roundId: "r1", level: "love" });
    insertVote(db, { id: "v4", userId: "u1", gameId: "gEarlyTie", roundId: "r1", level: "ok" });
    insertVote(db, { id: "v5", userId: "u2", gameId: "gEarlyTie", roundId: "r1", level: "ok" });
    insertFlag(db, "gTop", "u1");
    insertFlag(db, "gTop", "u2");
    insertFlag(db, "gEarlyTie", "u2");

    const closed = await closeRound(db, "finish");
    expect(closed).not.toBeNull();
    expect(closed?.roundId).toBe("r1");
    expect(closed?.standings).toEqual([
      { gameId: "gTop", score: 4, flagCount: 2, loves: 1, oks: 1, heat: 1 },
      { gameId: "gEarlyTie", score: 2, flagCount: 1, loves: 0, oks: 2, heat: 0 },
      { gameId: "gLateTie", score: 2, flagCount: 0, loves: 1, oks: 0, heat: 0 },
      { gameId: "gZero", score: 0, flagCount: 0, loves: 0, oks: 0, heat: 0 },
    ]);

    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(round?.status).toBe("picking");
    expect(round?.closedReason).toBe("finish");
    expect(round?.triggeredBy).toBeNull();
    expect(round?.closedAt).toBeInstanceOf(Date);
    expect(JSON.parse(round?.standingsJson ?? "[]")).toEqual(closed?.standings);

    const votesAfter = await db.select().from(votes).all();
    expect(votesAfter).toHaveLength(5);
    expect(votesAfter.every((vote) => vote.roundId === "r1")).toBe(true);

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
    insertVote(db, { id: "v1", userId: "u2", gameId: "g2", roundId: "r1", level: "love" });

    expect(await forceCloseRoundFor(db, "admin-1")).toEqual({ roundId: "r1" });

    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(round?.status).toBe("picking");
    expect(round?.closedReason).toBe("forced");
    expect(round?.triggeredBy).toBe("admin-1");
    expect(round?.closedAt).toBeInstanceOf(Date);
    expect(JSON.parse(round?.standingsJson ?? "[]")).toEqual([
      { gameId: "g2", score: 2, flagCount: 0, loves: 1, oks: 0, heat: 0 },
      { gameId: "g1", score: 0, flagCount: 0, loves: 0, oks: 0, heat: 0 },
    ]);
  });
});

describe("parseStandings", () => {
  it("still parses snapshots written before the ok/love model, defaulting components to 0", () => {
    const legacy = JSON.stringify([
      { gameId: "g1", score: 7, flagCount: 2 },
      { gameId: "g2", score: 4, flagCount: 0 },
    ]);
    expect(parseStandings(legacy)).toEqual([
      { gameId: "g1", score: 7, flagCount: 2, loves: 0, oks: 0, heat: 0 },
      { gameId: "g2", score: 4, flagCount: 0, loves: 0, oks: 0, heat: 0 },
    ]);
    expect(parseStandings(null)).toEqual([]);
  });
});

describe("preSelectedGameId", () => {
  it("picks the top eligible game from the frozen standings", async () => {
    const db = createTestDb();
    createGame(db, "gBlocked", { createdAt: atMinutes(0) });
    createGame(db, "gEligible", { createdAt: atMinutes(1) });
    createGame(db, "gLow", { createdAt: atMinutes(2) });
    createRound(db, "r1", "open");
    insertVote(db, { id: "v1", userId: "u1", gameId: "gBlocked", roundId: "r1", level: "love" });
    insertVote(db, { id: "v2", userId: "u2", gameId: "gBlocked", roundId: "r1", level: "ok" });
    insertVote(db, { id: "v3", userId: "u1", gameId: "gEligible", roundId: "r1", level: "love" });
    insertVote(db, { id: "v4", userId: "u1", gameId: "gLow", roundId: "r1", level: "ok" });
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
    createGame(db, "gBlocked", { createdAt: atMinutes(0) });
    createGame(db, "gWinner", { createdAt: atMinutes(1) });
    createGame(db, "gRunner", { createdAt: atMinutes(2) });
    createGame(db, "gLonelyOk", { createdAt: atMinutes(3) });
    createGame(db, "gUnvoted", { createdAt: atMinutes(4) });
    createRound(db, "r1", "open");

    insertVote(db, { id: "vB1", userId: "u1", gameId: "gBlocked", roundId: "r1", level: "love" });
    insertVote(db, { id: "vB2", userId: "u2", gameId: "gBlocked", roundId: "r1", level: "love" });
    insertVote(db, { id: "vW1", userId: "u1", gameId: "gWinner", roundId: "r1", level: "love" });
    insertVote(db, { id: "vW2", userId: "u2", gameId: "gWinner", roundId: "r1", level: "ok" });
    insertVote(db, { id: "vR1", userId: "u1", gameId: "gRunner", roundId: "r1", level: "love" });
    insertVote(db, { id: "vR2", userId: "u2", gameId: "gRunner", roundId: "r1", level: "ok" });
    insertVote(db, { id: "vL1", userId: "u2", gameId: "gLonelyOk", roundId: "r1", level: "ok" });
    insertFlag(db, "gBlocked", "u1");
    insertFlag(db, "gBlocked", "u2");

    await closeRound(db, "finish");
  }

  it("resets the winner's heat, decays the others, deletes the round's votes and opens a fresh round", async () => {
    const db = createTestDb();
    await seedPickingRound(db);

    const roundBeforePick = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(await preSelectedGameId(db, roundBeforePick!)).toBe("gWinner");

    const result = await confirmPick(db, "gWinner");
    expect(result.winnerGameId).toBe("gWinner");
    expect(result.newRoundId).not.toBe("r1");

    const winner = await db.select().from(games).where(eq(games.id, "gWinner")).get();
    expect(winner).toMatchObject({
      status: "playing",
      heat: 0,
    });
    expect(winner?.startedAt).toBeInstanceOf(Date);
    expect(winner?.decidedAt).toBeInstanceOf(Date);

    // Standings at close: gBlocked 4 (2 loves, blocked), gWinner 3, gRunner 3,
    // gLonelyOk 1, gUnvoted 0 — heat = floor(score / 2) on the non-winners.
    expect(
      await db.select().from(games).where(eq(games.id, "gRunner")).get(),
    ).toMatchObject({ status: "backlog", heat: 1 });
    expect(
      await db.select().from(games).where(eq(games.id, "gBlocked")).get(),
    ).toMatchObject({ status: "backlog", heat: 2 });
    expect(
      await db.select().from(games).where(eq(games.id, "gLonelyOk")).get(),
    ).toMatchObject({ status: "backlog", heat: 0 });
    expect(
      await db.select().from(games).where(eq(games.id, "gUnvoted")).get(),
    ).toMatchObject({ status: "backlog", heat: 0 });

    const oldRound = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(oldRound?.status).toBe("done");
    expect(oldRound?.winnerGameId).toBe("gWinner");
    const newRound = await db.select().from(rounds).where(eq(rounds.id, result.newRoundId)).get();
    expect(newRound?.status).toBe("open");
    expect(newRound?.openedAt).toBeInstanceOf(Date);

    expect(await db.select().from(votes).all()).toHaveLength(0);

    const state = await getRoundStateFor(db, "u1");
    expect(state.round).toMatchObject({
      id: result.newRoundId,
      status: "open",
      lovesLeft: 2,
    });
    expect(state.ranked.map((game) => [game.id, game.score])).toEqual([
      ["gBlocked", 2],
      ["gRunner", 1],
      ["gLonelyOk", 0],
      ["gUnvoted", 0],
    ]);
  });

  it("chains heat across consecutive rounds: 4 → 2 → 1 → 0", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createUser(db, "u2", "Sam");
    createGame(db, "gHero1");
    createGame(db, "gHero2");
    createGame(db, "gHero3");
    createGame(db, "gLoser");

    const finishPlaying = async (gameId: string) => {
      await db
        .update(games)
        .set({ status: "finished", finishedAt: new Date() })
        .where(eq(games.id, gameId))
        .run();
    };

    await setVoteFor(db, "u1", "gLoser", "love");
    await setVoteFor(db, "u2", "gLoser", "love");
    await closeRound(db, "finish");
    await confirmPick(db, "gHero1");
    expect(
      (await db.select().from(games).where(eq(games.id, "gLoser")).get())?.heat,
    ).toBe(2);

    await finishPlaying("gHero1");
    await closeRound(db, "finish");
    await confirmPick(db, "gHero2");
    expect(
      (await db.select().from(games).where(eq(games.id, "gLoser")).get())?.heat,
    ).toBe(1);

    await finishPlaying("gHero2");
    await closeRound(db, "finish");
    await confirmPick(db, "gHero3");
    expect(
      (await db.select().from(games).where(eq(games.id, "gLoser")).get())?.heat,
    ).toBe(0);
  });

  it("leaves a game added while picking untouched by the heat updates", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gWinner");
    createGame(db, "gLoser");
    createRound(db, "r1", "open");
    insertVote(db, { id: "v1", userId: "u1", gameId: "gLoser", roundId: "r1", level: "love" });
    await closeRound(db, "finish");

    createGame(db, "gAddedDuringPicking", { heat: 5 });
    await confirmPick(db, "gWinner");
    expect(
      (await db.select().from(games).where(eq(games.id, "gAddedDuringPicking")).get())?.heat,
    ).toBe(5);
  });

  it("allows confirming a blocked game as a deliberate override", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex", true);
    createUser(db, "u2", "Sam");
    createGame(db, "gBlocked", { createdAt: atMinutes(0) });
    createGame(db, "gEligible", { createdAt: atMinutes(1) });
    createRound(db, "r1", "open");
    insertVote(db, { id: "v1", userId: "u1", gameId: "gBlocked", roundId: "r1", level: "love" });
    insertVote(db, { id: "v2", userId: "u2", gameId: "gEligible", roundId: "r1", level: "love" });
    insertFlag(db, "gBlocked", "u1");
    insertFlag(db, "gBlocked", "u2");
    await closeRound(db, "forced", "u1");

    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(await preSelectedGameId(db, round!)).toBe("gEligible");

    const result = await confirmPick(db, "gBlocked");
    expect(result.winnerGameId).toBe("gBlocked");
    expect(
      (await db.select().from(games).where(eq(games.id, "gBlocked")).get()),
    ).toMatchObject({ status: "playing", heat: 0 });
    expect(
      (await db.select().from(games).where(eq(games.id, "gEligible")).get())?.heat,
    ).toBe(1);
  });

  it("rejects non-backlog games, unknown games and missing picking rounds atomically", async () => {
    const db = createTestDb();
    createGame(db, "gBacklog");
    createGame(db, "gFinished", { status: "finished" });
    createRound(db, "r1", "open");
    insertVote(db, { id: "v1", userId: "u1", gameId: "gBacklog", roundId: "r1", level: "ok" });

    await expect(confirmPick(db, "gBacklog")).rejects.toThrow(/No round is waiting/);

    await closeRound(db, "finish");
    await expect(confirmPick(db, "gFinished")).rejects.toThrow(/Only backlog games/);
    await expect(confirmPick(db, "missing")).rejects.toThrow(/Game not found/);

    expect(await db.select().from(rounds).all()).toHaveLength(1);
    expect((await db.select().from(rounds).where(eq(rounds.id, "r1")).get())?.status).toBe("picking");
    expect((await db.select().from(games).where(eq(games.id, "gBacklog")).get())?.status).toBe("backlog");
    expect(await db.select().from(votes).all()).toHaveLength(1);

    await confirmPick(db, "gBacklog");
    await expect(confirmPick(db, "gFinished")).rejects.toThrow(/No round is waiting/);
  });

  it("rejects the pick while another game is already playing and leaves the round picking", async () => {
    const db = createTestDb();
    createGame(db, "gPlaying", { status: "playing" });
    createGame(db, "gBacklog");
    createRound(db, "r1", "open");
    insertVote(db, { id: "v1", userId: "u1", gameId: "gBacklog", roundId: "r1", level: "ok" });
    await closeRound(db, "finish");

    await expect(confirmPick(db, "gBacklog")).rejects.toThrow(
      /Another game is already playing\. Finish it before picking the next game\./,
    );

    expect((await db.select().from(rounds).where(eq(rounds.id, "r1")).get())?.status).toBe("picking");
    expect((await db.select().from(games).where(eq(games.id, "gBacklog")).get())?.status).toBe("backlog");
    expect(await db.select().from(votes).all()).toHaveLength(1);
  });
});
