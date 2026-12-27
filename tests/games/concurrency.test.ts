import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { DB } from "../../src/server/db/client";
import { gameRatings, games, rounds } from "../../src/server/db/schema";
import {
  finishGameFor,
  startPlayingFor,
} from "../../src/server/games/service";
import { createTestDb } from "../helpers/db";
import { atMinutes } from "../voting/helpers";

function seedGame(
  db: DB,
  id: string,
  status: "backlog" | "chosen" | "playing" | "finished",
): void {
  db.insert(games)
    .values({
      id,
      title: id,
      status,
      createdBy: "u1",
      createdAt: atMinutes(0),
    })
    .run();
}

function messages(results: PromiseSettledResult<unknown>[]): string[] {
  return results
    .filter((result): result is PromiseRejectedResult => result.status === "rejected")
    .map((result) =>
      result.reason instanceof Error ? result.reason.message : String(result.reason),
    );
}

describe("games concurrency guards", () => {
  it("lets only one of two concurrent startPlaying calls win", async () => {
    const db = createTestDb();
    seedGame(db, "g1", "chosen");

    const results = await Promise.allSettled([
      startPlayingFor(db, "g1"),
      startPlayingFor(db, "g1"),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = messages(results);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatch(/only a chosen game can be started/i);
    const row = await db.select().from(games).where(eq(games.id, "g1")).get();
    expect(row?.status).toBe("playing");
    expect(row?.startedAt).toBeInstanceOf(Date);
  });

  it("leaves exactly one playing game when two chosen games start concurrently", async () => {
    const db = createTestDb();
    seedGame(db, "gA", "chosen");
    seedGame(db, "gB", "chosen");

    const results = await Promise.allSettled([
      startPlayingFor(db, "gA"),
      startPlayingFor(db, "gB"),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = messages(results);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatch(/another game is already playing/i);

    const allGames = await db.select().from(games).all();
    const playing = allGames.filter((row) => row.status === "playing");
    expect(playing).toHaveLength(1);
  });

  it("lets only one of two concurrent finishGame calls win", async () => {
    const db = createTestDb();
    seedGame(db, "g1", "playing");
    db.insert(rounds).values({ id: "r1", status: "open", openedAt: atMinutes(0) }).run();

    const results = await Promise.allSettled([
      finishGameFor(db, "u1", "g1", 4),
      finishGameFor(db, "u2", "g1", 5),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = messages(results);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatch(/only a playing game can be finished/i);

    expect((await db.select().from(games).where(eq(games.id, "g1")).get())?.status).toBe(
      "finished",
    );
    expect(await db.select().from(gameRatings).all()).toHaveLength(1);
    expect((await db.select().from(rounds).where(eq(rounds.id, "r1")).get())?.status).toBe(
      "picking",
    );
  });
});
