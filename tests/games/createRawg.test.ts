import { describe, expect, it, vi } from "vitest";
import { count, eq } from "drizzle-orm";
import { games } from "../../src/server/db/schema";
import type { DB } from "../../src/server/db/client";
import { createGameFor } from "../../src/server/games/service";
import type { CreateGameValues } from "../../src/server/games/service";
import { createTestDb } from "../helpers/db";

function values(title: string, rawgId: number): CreateGameValues {
  return {
    title,
    pitch: "",
    rawgId,
  };
}

const noopImport = async () => ({ added: 0 });

describe("createGameFor with RAWG data", () => {
  it("stores rawgId and delegates import using only the server-side id", async () => {
    const db = createTestDb();
    const importScreenshots = vi.fn(
      async (_db: DB, _gameId: string, _userId: string, _rawgId: number) => ({ added: 2 }),
    );

    const { id } = await createGameFor(db, "u1", values("Hades", 3498), {
      importScreenshots,
    });

    const row = await db.select().from(games).where(eq(games.id, id)).get();
    expect(row?.rawgId).toBe(3498);
    expect(importScreenshots).toHaveBeenCalledTimes(1);
    expect(importScreenshots).toHaveBeenCalledWith(db, id, "u1", 3498);
  });

  it("still creates the game and logs a sanitized error when the import fails", async () => {
    const db = createTestDb();
    const importScreenshots = vi.fn(
      async (_db: DB, _gameId: string, _userId: string, _rawgId: number) => {
        throw new Error("network down with a sensitive URL");
      },
    );
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      const { id } = await createGameFor(db, "u1", values("Hollow Knight", 361), {
        importScreenshots,
      });

      expect(await db.select().from(games).where(eq(games.id, id)).get()).toMatchObject({
        id,
        title: "Hollow Knight",
        rawgId: 361,
      });
      expect(log).toHaveBeenCalledWith(
        `[mondayquest] RAWG screenshot import failed for game ${id} (rawgId 361).`,
      );
      expect(log.mock.calls.flat().join(" ")).not.toContain("sensitive URL");
    } finally {
      log.mockRestore();
    }
  });

  it("enforces the global game cap in the insert transaction", async () => {
    const db = createTestDb();
    await createGameFor(db, "u1", values("One", 1), { maxGames: 1, importScreenshots: noopImport });

    await expect(
      createGameFor(db, "u2", values("Two", 2), { maxGames: 1, importScreenshots: noopImport }),
    ).rejects.toThrow(/game limit/);
    expect((await db.select({ total: count() }).from(games).get())?.total).toBe(1);
  });
});
