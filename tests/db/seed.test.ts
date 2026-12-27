import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { casts, gameRatings, games, inviteTokens, rounds, users, vetoes } from "../../src/server/db/schema";
import { seed } from "../../src/server/db/seed";

describe("seed", () => {
  it("creates the demo dataset and refuses to run twice", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");

    await seed(db, now);

    const allUsers = await db.select().from(users).all();
    expect(allUsers).toHaveLength(2);
    expect(allUsers[0]?.isAdmin).toBe(true);
    expect(allUsers[1]?.isAdmin).toBe(false);

    const allGames = await db.select().from(games).all();
    expect(allGames.filter((game) => game.status === "backlog")).toHaveLength(5);
    expect(allGames.filter((game) => game.status === "playing")).toHaveLength(1);
    expect(allGames.filter((game) => game.status === "finished")).toHaveLength(1);

    const finished = allGames.find((game) => game.status === "finished")!;
    const finishedRatings = await db.select().from(gameRatings).where(eq(gameRatings.gameId, finished.id)).all();
    expect(finishedRatings).toHaveLength(2);

    const openRounds = await db.select().from(rounds).where(eq(rounds.status, "open")).all();
    expect(openRounds).toHaveLength(1);

    const allCasts = await db.select().from(casts).all();
    expect(allCasts.length).toBeGreaterThan(0);
    expect(allCasts.every((cast) => cast.status === "active")).toBe(true);
    expect(allCasts.every((cast) => cast.roundId === openRounds[0]!.id)).toBe(true);

    const allFlags = await db.select().from(vetoes).all();
    expect(allFlags).toHaveLength(2);

    await expect(seed(db, now)).rejects.toThrow(/refusing to seed/i);
  });

  it("rolls back all demo data when the protected invite file cannot be written", async () => {
    const db = createTestDb();

    await expect(
      seed(db, new Date("2026-01-10T12:00:00Z"), {
        onInviteToken: () => {
          throw new Error("disk full");
        },
      }),
    ).rejects.toThrow(/disk full/);

    expect(await db.select().from(users).all()).toHaveLength(0);
    expect(await db.select().from(games).all()).toHaveLength(0);
    expect(await db.select().from(inviteTokens).all()).toHaveLength(0);
  });
});
