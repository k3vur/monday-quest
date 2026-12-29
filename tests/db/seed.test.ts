import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { votes, games, inviteTokens, rounds, users, vetoes } from "../../src/server/db/schema";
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
    expect(finished.startedAt).toBeInstanceOf(Date);
    expect(finished.finishedAt).toBeInstanceOf(Date);

    const openRounds = await db.select().from(rounds).where(eq(rounds.status, "open")).all();
    expect(openRounds).toHaveLength(1);

    const allVotes = await db.select().from(votes).all();
    expect(allVotes.length).toBeGreaterThan(0);
    expect(allVotes.every((vote) => vote.roundId === openRounds[0]!.id)).toBe(true);
    const loveVotes = allVotes.filter((vote) => vote.level === "love");
    for (const userId of [allUsers[0]!.id, allUsers[1]!.id]) {
      expect(
        loveVotes.filter((vote) => vote.userId === userId).length,
      ).toBeLessThanOrEqual(2);
    }
    const balatro = allGames.find((game) => game.title === "Balatro")!;
    expect(balatro.heat).toBe(2);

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
