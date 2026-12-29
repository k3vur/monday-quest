import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { DB } from "../../src/server/db/client";
import { games, rounds } from "../../src/server/db/schema";
import { finishGameFor } from "../../src/server/games/service";
import { createTestDb } from "../helpers/db";
import { atMinutes } from "../voting/helpers";

function seedGame(
  db: DB,
  id: string,
  status: "backlog" | "playing" | "finished",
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
  it("lets only one of two concurrent finishGame calls win", async () => {
    const db = createTestDb();
    seedGame(db, "g1", "playing");
    db.insert(rounds).values({ id: "r1", status: "open", openedAt: atMinutes(0) }).run();

    const results = await Promise.allSettled([
      finishGameFor(db, "g1"),
      finishGameFor(db, "g1"),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = messages(results);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatch(/only a playing game can be finished/i);

    expect((await db.select().from(games).where(eq(games.id, "g1")).get())?.status).toBe(
      "finished",
    );
    // Finishing no longer closes the round: it stays open for casting until
    // the admin's forced close freezes the pick.
    expect((await db.select().from(rounds).where(eq(rounds.id, "r1")).get())?.status).toBe("open");
  });
});
