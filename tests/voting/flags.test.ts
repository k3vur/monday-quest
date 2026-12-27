import { describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/db";
import { vetoes } from "../../src/server/db/schema";
import {
  flagGameFor,
  getRoundStateFor,
  unflagGameFor,
} from "../../src/server/voting/service";
import {
  atMinutes,
  createGame,
  createRound,
  createUser,
  insertCast,
} from "./helpers";

describe("flagGameFor and unflagGameFor", () => {
  it("is idempotent per member and game", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "g1");

    await flagGameFor(db, "u1", "g1");
    await flagGameFor(db, "u1", "g1");
    expect(await db.select().from(vetoes).all()).toHaveLength(1);

    await unflagGameFor(db, "u1", "g1");
    await unflagGameFor(db, "u1", "g1");
    expect(await db.select().from(vetoes).all()).toHaveLength(0);
  });

  it("only allows flagging backlog games", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createGame(db, "gChosen", { status: "chosen" });
    createGame(db, "gPlaying", { status: "playing" });
    createGame(db, "gFinished", { status: "finished" });

    for (const gameId of ["gChosen", "gPlaying", "gFinished"]) {
      await expect(flagGameFor(db, "u1", gameId)).rejects.toThrow(/Only backlog games/);
      await expect(unflagGameFor(db, "u1", gameId)).rejects.toThrow(/Only backlog games/);
    }
    await expect(flagGameFor(db, "u1", "missing")).rejects.toThrow(/Game not found/);
    expect(await db.select().from(vetoes).all()).toHaveLength(0);
  });

  it("enforces the limit of two active flags per member and frees slots on unflag", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createUser(db, "u2", "Sam");
    createGame(db, "g1");
    createGame(db, "g2");
    createGame(db, "g3");
    createGame(db, "g4");

    await flagGameFor(db, "u1", "g1");
    await flagGameFor(db, "u1", "g2");
    await expect(flagGameFor(db, "u1", "g3")).rejects.toThrow(/at most 2 games/);
    expect(await db.select().from(vetoes).all()).toHaveLength(2);

    await flagGameFor(db, "u1", "g1");
    expect(await db.select().from(vetoes).all()).toHaveLength(2);

    await flagGameFor(db, "u2", "g3");
    await unflagGameFor(db, "u1", "g1");
    await flagGameFor(db, "u1", "g3");
    expect(await db.select().from(vetoes).all()).toHaveLength(3);
    await expect(flagGameFor(db, "u1", "g4")).rejects.toThrow(/at most 2 games/);

    expect(
      (
        await db
          .select()
          .from(vetoes)
          .all()
      )
        .filter((veto) => veto.gameId === "g3")
        .map((veto) => veto.userId)
        .sort(),
    ).toEqual(["u1", "u2"]);

    await unflagGameFor(db, "u1", "g2");
    await flagGameFor(db, "u1", "g4");
    expect(
      (
        await db
          .select()
          .from(vetoes)
          .all()
      )
        .filter((veto) => veto.userId === "u1")
        .map((veto) => veto.gameId)
        .sort(),
    ).toEqual(["g3", "g4"]);
  });

  it("never changes scores and surfaces flag state with names visible", async () => {
    const db = createTestDb();
    createUser(db, "u1", "Alex");
    createUser(db, "u2", "Sam");
    createGame(db, "g1", { createdAt: atMinutes(1) });
    createGame(db, "g2", { createdAt: atMinutes(2) });
    createRound(db, "r1", "open");
    insertCast(db, { id: "c1", userId: "u1", gameId: "g1", roundId: "r1", points: 3 });

    await flagGameFor(db, "u1", "g1");
    let state = await getRoundStateFor(db, "u1");
    let summary = state.ranked.find((game) => game.id === "g1");
    expect(summary).toMatchObject({
      score: 3,
      myFlag: true,
      flagCount: 1,
      blocked: false,
    });
    expect(state.ranked.find((game) => game.id === "g2")).toMatchObject({
      myFlag: false,
      flagCount: 0,
    });

    await flagGameFor(db, "u2", "g1");
    state = await getRoundStateFor(db, "u1");
    summary = state.ranked.find((game) => game.id === "g1");
    expect(summary).toMatchObject({
      score: 3,
      myFlag: true,
      flagCount: 2,
      blocked: true,
    });

    await unflagGameFor(db, "u1", "g1");
    state = await getRoundStateFor(db, "u1");
    summary = state.ranked.find((game) => game.id === "g1");
    expect(summary).toMatchObject({
      score: 3,
      myFlag: false,
      flagCount: 1,
      blocked: false,
    });
  });
});
