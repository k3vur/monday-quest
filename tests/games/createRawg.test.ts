import { describe, expect, it, vi } from "vitest";
import { count, eq, sql } from "drizzle-orm";
import { games } from "../../src/server/db/schema";
import type { DB } from "../../src/server/db/client";
import { createGameFor } from "../../src/server/games/service";
import type { CreateGameValues } from "../../src/server/games/service";
import { createTestDb } from "../helpers/db";

function values(
  title: string,
  rawgId: number,
  rawgSlug?: string,
  trailerYoutubeId?: string | null,
): CreateGameValues {
  return {
    title,
    pitch: "",
    rawgId,
    ...(rawgSlug !== undefined ? { rawgSlug } : {}),
    ...(trailerYoutubeId !== undefined ? { trailerYoutubeId } : {}),
  };
}

const noopImport = async () => ({ added: 0 });

describe("createGameFor with RAWG data", () => {
  it("stores rawgId and slug, and delegates import using only the server-side id", async () => {
    const db = createTestDb();
    const importScreenshots = vi.fn(
      async (_db: DB, _gameId: string, _userId: string, _rawgId: number) => ({ added: 2 }),
    );

    const { id } = await createGameFor(db, "u1", values("Hades", 3498, "hades"), {
      importScreenshots,
    });

    const row = await db.select().from(games).where(eq(games.id, id)).get();
    expect(row?.rawgId).toBe(3498);
    expect(row?.rawgSlug).toBe("hades");
    expect(importScreenshots).toHaveBeenCalledTimes(1);
    expect(importScreenshots).toHaveBeenCalledWith(db, id, "u1", 3498);
  });

  it("stores a null slug when none is provided", async () => {
    const db = createTestDb();

    const { id } = await createGameFor(db, "u1", values("No Slug", 7), {
      importScreenshots: noopImport,
    });

    const row = await db.select().from(games).where(eq(games.id, id)).get();
    expect(row?.rawgSlug).toBeNull();
  });

  it("stores the trailer youtube id when one is provided", async () => {
    const db = createTestDb();

    const { id } = await createGameFor(
      db,
      "u1",
      values("Hades", 3498, "hades", "dQw4w9WgXcQ"),
      { importScreenshots: noopImport },
    );

    const row = await db.select().from(games).where(eq(games.id, id)).get();
    expect(row?.trailerYoutubeId).toBe("dQw4w9WgXcQ");
  });

  it("stores a null trailer when none is provided", async () => {
    const db = createTestDb();

    const { id } = await createGameFor(db, "u1", values("No Trailer", 11), {
      importScreenshots: noopImport,
    });

    const row = await db.select().from(games).where(eq(games.id, id)).get();
    expect(row?.trailerYoutubeId).toBeNull();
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

describe("duplicate RAWG game prevention", () => {
  it("rejects a second game with the same rawgId with a friendly error", async () => {
    const db = createTestDb();
    await createGameFor(db, "u1", values("Hades", 3498, "hades"), {
      importScreenshots: noopImport,
    });

    await expect(
      createGameFor(db, "u2", values("Hades (again)", 3498), { importScreenshots: noopImport }),
    ).rejects.toThrow(/already been added/);
    expect((await db.select({ total: count() }).from(games).get())?.total).toBe(1);
  });

  it("rejects duplicates even when the existing game is finished", async () => {
    const db = createTestDb();
    const { id } = await createGameFor(db, "u1", values("Hades", 3498), {
      importScreenshots: noopImport,
    });
    await db.run(sql`UPDATE games SET status = 'finished' WHERE id = ${id}`);

    await expect(
      createGameFor(db, "u2", values("Hades (replay)", 3498), { importScreenshots: noopImport }),
    ).rejects.toThrow(/already been added/);
  });

  it("still allows a different game after a duplicate is rejected", async () => {
    const db = createTestDb();
    await createGameFor(db, "u1", values("Hades", 3498), { importScreenshots: noopImport });
    await expect(
      createGameFor(db, "u2", values("Hades (again)", 3498), { importScreenshots: noopImport }),
    ).rejects.toThrow(/already been added/);

    const { id } = await createGameFor(db, "u2", values("Balatro", 13103), {
      importScreenshots: noopImport,
    });
    expect((await db.select().from(games).where(eq(games.id, id)).get())?.rawgId).toBe(13103);
  });

  it("enforces rawgId uniqueness at the database level even when the guard is bypassed", async () => {
    const db = createTestDb();
    const now = Date.now();
    const row = (id: string) => sql`
      INSERT INTO games (id, title, status, pitch, rawg_id, created_by, created_at)
      VALUES (${id}, 'Hades', 'backlog', '', 3498, 'u1', ${now})
    `;
    await db.run(row("g1"));

    expect(() => db.run(row("g2"))).toThrow();
    expect((await db.select({ total: count() }).from(games).get())?.total).toBe(1);
  });

  it("lists rawg-indexed games with their status for the add-game UI", async () => {
    const db = createTestDb();
    await createGameFor(db, "u1", values("Hades", 3498, "hades"), {
      importScreenshots: noopImport,
    });
    const { id } = await createGameFor(db, "u1", values("Balatro", 13103), {
      importScreenshots: noopImport,
    });
    await db.run(sql`UPDATE games SET status = 'playing' WHERE id = ${id}`);
    await db.run(
      sql`INSERT INTO games (id, title, status, pitch, created_by, created_at) VALUES ('legacy', 'Old Row', 'backlog', '', 'u1', ${Date.now()})`,
    );

    const { listRawgGamesFor } = await import("../../src/server/games/service");
    const index = await listRawgGamesFor(db);
    expect(index).toEqual([
      { rawgId: 3498, title: "Hades", status: "backlog" },
      { rawgId: 13103, title: "Balatro", status: "playing" },
    ]);
  });
});
