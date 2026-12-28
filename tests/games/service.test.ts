import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import type { DB } from "../../src/server/db/client";
import {
  appCounters,
  casts,
  games,
  pitches,
  rounds,
  screenshots,
  swipes,
  users,
  vetoes,
} from "../../src/server/db/schema";
import { closeOpenRound } from "../../src/server/voting/rounds";
import { saveMedia } from "../../src/server/media/store";
import {
  createGameFor,
  deleteGameFor,
  finishGameFor,
  getGameFor,
  listGamesFor,
  updateGameFor,
} from "../../src/server/games/service";
import { createTestDb } from "../helpers/db";
import { atMinutes } from "../voting/helpers";

let tempDir: string;
let previousDataDir: string | undefined;

beforeEach(async () => {
  previousDataDir = process.env.DATA_DIR;
  tempDir = await mkdtemp(join(tmpdir(), "gb-games-service-"));
  process.env.DATA_DIR = tempDir;
});

afterEach(async () => {
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
  await rm(tempDir, { recursive: true, force: true });
});

interface GameSeed {
  id: string;
  title?: string;
  status?: "backlog" | "playing" | "finished";
  createdBy?: string;
  createdAt?: Date;
  pitch?: string;
  trailerYoutubeId?: string | null;
  startedAt?: Date | null;
  finishedAt?: Date | null;
}

function seedUsers(db: DB): void {
  db.insert(users)
    .values([
      { id: "u1", name: "Alex", isAdmin: true, createdAt: atMinutes(0) },
      { id: "u2", name: "Sam", isAdmin: false, createdAt: atMinutes(0) },
      { id: "u3", name: "Jo", isAdmin: false, createdAt: atMinutes(0) },
    ])
    .run();
}

function seedGame(db: DB, input: GameSeed): void {
  db.insert(games)
    .values({
      id: input.id,
      title: input.title ?? input.id,
      status: input.status ?? "backlog",
      pitch: input.pitch ?? "",
      trailerYoutubeId: input.trailerYoutubeId ?? null,
      startedAt: input.startedAt ?? null,
      finishedAt: input.finishedAt ?? null,
      createdBy: input.createdBy ?? "u1",
      createdAt: input.createdAt ?? atMinutes(0),
    })
    .run();
}

function seedCast(
  db: DB,
  input: {
    id: string;
    userId: string;
    gameId: string;
    roundId?: string;
    points: number;
    status?: "active" | "revoked" | "consumed";
    carried?: boolean;
    castAt?: Date;
  },
): void {
  db.insert(casts)
    .values({
      id: input.id,
      userId: input.userId,
      gameId: input.gameId,
      roundId: input.roundId ?? "r1",
      points: input.points,
      carried: input.carried ?? false,
      status: input.status ?? "active",
      castAt: input.castAt ?? atMinutes(0),
    })
    .run();
}

describe("listGamesFor", () => {
  it("builds summaries with scores, my points, flags, thumbs and score ordering", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, { id: "g1", title: "Alpha", createdAt: atMinutes(0) });
    seedGame(db, { id: "g2", title: "Beta", createdAt: atMinutes(1) });
    seedGame(db, { id: "g3", title: "Gamma", status: "finished", createdAt: atMinutes(2) });

    seedCast(db, { id: "c1", userId: "u1", gameId: "g1", points: 2 });
    seedCast(db, { id: "c2", userId: "u1", gameId: "g1", points: 1 });
    seedCast(db, { id: "c3", userId: "u2", gameId: "g1", points: 2 });
    seedCast(db, { id: "c4", userId: "u1", gameId: "g1", points: 5, status: "revoked" });
    seedCast(db, { id: "c5", userId: "u2", gameId: "g2", points: 4 });
    seedCast(db, { id: "c6", userId: "u1", gameId: "g2", points: 9, status: "consumed" });
    seedCast(db, { id: "c7", userId: "u3", gameId: "g3", points: 7 });

    db.insert(vetoes)
      .values([
        { gameId: "g2", userId: "u1", createdAt: atMinutes(1) },
        { gameId: "g2", userId: "u2", createdAt: atMinutes(2) },
        { gameId: "g1", userId: "u2", createdAt: atMinutes(3) },
      ])
      .run();

    db.insert(screenshots)
      .values([
        {
          id: "s2",
          gameId: "g1",
          filename: "late.webp",
          caption: "",
          uploadedBy: "u1",
          createdAt: atMinutes(20),
        },
        {
          id: "s1",
          gameId: "g1",
          filename: "early.webp",
          caption: "",
          uploadedBy: "u1",
          createdAt: atMinutes(10),
        },
      ])
      .run();

    const all = await listGamesFor(db, "u1");
    expect(all.map((game) => [game.id, game.score])).toEqual([
      ["g3", 7],
      ["g1", 5],
      ["g2", 4],
    ]);

    const byId = new Map(all.map((game) => [game.id, game]));
    expect(byId.get("g1")).toEqual({
      id: "g1",
      title: "Alpha",
      status: "backlog",
      pitch: "",
      trailerYoutubeId: null,
      createdAt: "2026-01-10T12:00:00.000Z",
      rawgSlug: null,
      score: 5,
      myPoints: 3,
      myFlag: false,
      flagCount: 1,
      blocked: false,
      screenshotCount: 2,
      coverThumb: "/media/g1/early_t.webp",
    });
    expect(byId.get("g2")).toMatchObject({
      score: 4,
      myPoints: 0,
      myFlag: true,
      flagCount: 2,
      blocked: true,
      screenshotCount: 0,
      coverThumb: null,
    });
    expect(byId.get("g3")).toMatchObject({
      score: 7,
      myPoints: 0,
      myFlag: false,
      flagCount: 0,
      blocked: false,
      coverThumb: null,
    });

    const backlog = await listGamesFor(db, "u1", "backlog");
    expect(backlog.map((game) => game.id)).toEqual(["g1", "g2"]);
    expect((await listGamesFor(db, "u1", "finished")).map((game) => game.id)).toEqual(["g3"]);
    expect(await listGamesFor(db, "u1", "playing")).toEqual([]);
  });
});

describe("getGameFor", () => {
  it("returns the full detail DTO with creator name, casters and flags", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, {
      id: "g1",
      title: "Alpha",
      createdBy: "u1",
      createdAt: atMinutes(5),
      pitch: "Pitch text",
      trailerYoutubeId: "dQw4w9WgXcQ",
    });

    seedCast(db, { id: "c1", userId: "u1", gameId: "g1", points: 2, castAt: atMinutes(10) });
    seedCast(db, { id: "c2", userId: "u1", gameId: "g1", points: 1, castAt: atMinutes(12) });
    seedCast(db, { id: "c3", userId: "u2", gameId: "g1", points: 2, castAt: atMinutes(11) });
    seedCast(db, { id: "c4", userId: "u3", gameId: "g1", points: 4, status: "revoked" });

    db.insert(vetoes)
      .values([
        { gameId: "g1", userId: "u3", createdAt: atMinutes(21) },
        { gameId: "g1", userId: "u2", createdAt: atMinutes(20) },
      ])
      .run();

    db.insert(screenshots)
      .values({
        id: "s1",
        gameId: "g1",
        filename: "shot.webp",
        caption: "Cover",
        uploadedBy: "u2",
        createdAt: atMinutes(8),
      })
      .run();

    const detail = await getGameFor(db, "u1", "g1");
    expect(detail).toMatchObject({
      id: "g1",
      title: "Alpha",
      status: "backlog",
      pitch: "Pitch text",
      trailerYoutubeId: "dQw4w9WgXcQ",
      score: 5,
      myPoints: 3,
      myFlag: false,
      flagCount: 2,
      blocked: true,
      screenshotCount: 1,
      coverThumb: "/media/g1/shot_t.webp",
      createdAt: atMinutes(5).toISOString(),
      startedAt: null,
      finishedAt: null,
      createdBy: "Alex",
      screenshots: [
        {
          id: "s1",
          url: "/media/g1/shot.webp",
          thumbUrl: "/media/g1/shot.webp",
          caption: "Cover",
        },
      ],
      casters: [
        { userId: "u1", name: "Alex", points: 3 },
        { userId: "u2", name: "Sam", points: 2 },
      ],
      myCasts: [
        { id: "c1", points: 2, castAt: atMinutes(10).toISOString() },
        { id: "c2", points: 1, castAt: atMinutes(12).toISOString() },
      ],
      flaggers: ["Sam", "Jo"],
    });
  });

  it("reports no casts and the lifecycle dates for a finished game", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, {
      id: "g1",
      status: "finished",
      startedAt: atMinutes(100),
      finishedAt: atMinutes(500),
      createdBy: "u2",
    });

    const detail = await getGameFor(db, "u1", "g1");
    expect(detail.startedAt).toBe(atMinutes(100).toISOString());
    expect(detail.finishedAt).toBe(atMinutes(500).toISOString());
    expect(detail.createdBy).toBe("Sam");
    expect(detail.casters).toEqual([]);
    expect(detail.myCasts).toEqual([]);
    expect(detail.flaggers).toEqual([]);
    expect(detail.screenshots).toEqual([]);
  });

  it("throws for a missing game", async () => {
    const db = createTestDb();
    await expect(getGameFor(db, "u1", "missing")).rejects.toThrow(/game not found/i);
  });
});

describe("createGameFor and updateGameFor", () => {
  it("creates a backlog game owned by the creator", async () => {
    const db = createTestDb();
    seedUsers(db);
    const { id } = await createGameFor(
      db,
      "u2",
      {
        title: "Hades",
        pitch: "Escape the underworld.",
        rawgId: 3498,
      },
      { importScreenshots: async () => ({ added: 0 }) },
    );
    const row = await db.select().from(games).where(eq(games.id, id)).get();
    expect(row).toMatchObject({
      id,
      title: "Hades",
      status: "backlog",
      pitch: "Escape the underworld.",
      trailerYoutubeId: null,
      rawgId: 3498,
      createdBy: "u2",
    });
    expect(row?.createdAt).toBeInstanceOf(Date);
    expect((await getGameFor(db, "u1", id)).createdBy).toBe("Sam");
  });

  it("updates fields including clearing the trailer and leaves status alone", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, {
      id: "g1",
      status: "playing",
      title: "Old",
      pitch: "Old pitch",
      trailerYoutubeId: "dQw4w9WgXcQ",
      createdAt: atMinutes(0),
    });

    await updateGameFor(db, "g1", {
      title: "New",
      pitch: "New pitch",
      trailerYoutubeId: null,
    });
    const row = await db.select().from(games).where(eq(games.id, "g1")).get();
    expect(row).toMatchObject({
      title: "New",
      pitch: "New pitch",
      trailerYoutubeId: null,
      status: "playing",
    });

    await expect(
      updateGameFor(db, "missing", {
        title: "X",
        pitch: "",
        trailerYoutubeId: null,
      }),
    ).rejects.toThrow(/game not found/i);
  });
});

describe("finishGameFor", () => {
  it("finishes a playing game with no game left playing and closes the open round into picking", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, { id: "g1", status: "playing", startedAt: atMinutes(0) });
    db.insert(rounds)
      .values({ id: "r1", status: "open", openedAt: atMinutes(0) })
      .run();

    const result = await finishGameFor(db, "g1");
    expect(result).toEqual({ pickPending: true });

    const row = await db.select().from(games).where(eq(games.id, "g1")).get();
    expect(row?.status).toBe("finished");
    expect(row?.finishedAt).toBeInstanceOf(Date);
    expect(await db.select().from(games).where(eq(games.status, "playing")).all()).toEqual([]);

    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(round?.status).toBe("picking");
    expect(round?.closedReason).toBe("finish");
    expect(round?.closedAt).toBeInstanceOf(Date);
  });

  it("commits the finish before closing the round, leaving the round recoverable on close failure", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, { id: "g1", status: "playing" });
    db.insert(rounds)
      .values({ id: "r1", status: "open", openedAt: atMinutes(0) })
      .run();
    db.run(sql`
      CREATE TRIGGER fail_round_close BEFORE UPDATE ON rounds
      BEGIN SELECT RAISE(ABORT, 'close failed'); END
    `);

    // New ordering: the guarded game update is committed first. A close
    // failure leaves the round open with a finished game (recoverable
    // via forced close/pick), instead of the old rollback coupling that could
    // strand a picking round with a still-playing game.
    await expect(finishGameFor(db, "g1")).rejects.toThrow();
    expect(await db.select().from(games).where(eq(games.id, "g1")).get()).toMatchObject({
      status: "finished",
    });
    expect((await db.select().from(games).where(eq(games.id, "g1")).get())?.finishedAt).toBeInstanceOf(
      Date,
    );
    expect((await db.select().from(rounds).where(eq(rounds.id, "r1")).get())?.status).toBe("open");

    db.run(sql`DROP TRIGGER fail_round_close`);
    // The game is already finished (so a direct retry is rejected), but the
    // idempotent round close recovers the pending pick.
    await expect(finishGameFor(db, "g1")).rejects.toThrow(/only a playing game/i);
    expect(await closeOpenRound(db, { reason: "finish" })).toEqual({ roundId: "r1" });
    expect((await db.select().from(rounds).where(eq(rounds.id, "r1")).get())?.status).toBe("picking");
  });

  it("returns pickPending false when there is no open round to close", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, { id: "g1", status: "playing" });

    expect(await finishGameFor(db, "g1")).toEqual({ pickPending: false });
    expect(await db.select().from(rounds).all()).toHaveLength(0);
  });

  it("rejects non-playing and missing games without changing state", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, { id: "backlogGame", status: "backlog" });
    seedGame(db, { id: "finishedGame", status: "finished" });
    seedGame(db, { id: "playingGame", status: "playing" });
    db.insert(rounds)
      .values({ id: "r1", status: "open", openedAt: atMinutes(0) })
      .run();

    for (const id of ["backlogGame", "finishedGame"]) {
      await expect(finishGameFor(db, id)).rejects.toThrow(/only a playing game can be finished/i);
    }
    await expect(finishGameFor(db, "missing")).rejects.toThrow(/game not found/i);

    expect((await db.select().from(games).where(eq(games.id, "playingGame")).get())?.status).toBe("playing");
    expect((await db.select().from(rounds).where(eq(rounds.id, "r1")).get())?.status).toBe("open");

    await finishGameFor(db, "playingGame");
    await expect(finishGameFor(db, "playingGame")).rejects.toThrow(/only a playing game can be finished/i);
  });
});

describe("deleteGameFor", () => {
  it("cascades all related rows and removes the game media directory", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, { id: "g1", status: "playing", createdAt: atMinutes(0) });
    seedGame(db, { id: "g2", createdAt: atMinutes(1) });
    db.insert(rounds)
      .values([
        { id: "r1", status: "open", openedAt: atMinutes(0) },
        {
          id: "rDone",
          status: "done",
          winnerGameId: "g1",
          standingsJson: JSON.stringify([{ gameId: "g1", score: 3, flagCount: 0 }]),
        },
      ])
      .run();

    seedCast(db, { id: "c1", userId: "u1", gameId: "g1", points: 3 });
    seedCast(db, { id: "c2", userId: "u2", gameId: "g1", points: 2, status: "consumed" });
    seedCast(db, { id: "c3", userId: "u1", gameId: "g2", points: 1 });
    db.insert(vetoes)
      .values([
        { gameId: "g1", userId: "u2", createdAt: atMinutes(1) },
        { gameId: "g1", userId: "u3", createdAt: atMinutes(2) },
        { gameId: "g2", userId: "u2", createdAt: atMinutes(3) },
      ])
      .run();
    db.insert(swipes)
      .values([
        { gameId: "g1", userId: "u1", liked: true, createdAt: atMinutes(1) },
        { gameId: "g2", userId: "u1", liked: false, createdAt: atMinutes(2) },
      ])
      .run();
    db.insert(pitches)
      .values([
        { id: "p1", gameId: "g1", userId: "u2", text: "First pitch", createdAt: atMinutes(1) },
        { id: "p2", gameId: "g2", userId: "u2", text: "Other pitch", createdAt: atMinutes(1) },
      ])
      .run();
    db.insert(screenshots)
      .values([
        {
          id: "s1",
          gameId: "g1",
          filename: "shot.webp",
          bytes: 5,
          caption: "",
          uploadedBy: "u1",
          createdAt: atMinutes(1),
        },
        {
          id: "s2",
          gameId: "g2",
          filename: "other.webp",
          bytes: 7,
          caption: "",
          uploadedBy: "u1",
          createdAt: atMinutes(2),
        },
      ])
      .run();
    db.insert(appCounters).values({ name: "media_bytes", value: 12 }).run();
    await saveMedia("g1", "shot.webp", "image/webp", new Uint8Array(5));
    await saveMedia("g2", "other.webp", "image/webp", new Uint8Array(7));

    const mediaDir = join(tempDir, "media", "g1");
    const otherFile = join(tempDir, "media", "g2", "other.webp");

    await deleteGameFor(db, "g1");

    expect(await db.select().from(games).where(eq(games.id, "g1")).get()).toBeUndefined();
    expect(await db.select().from(casts).where(eq(casts.gameId, "g1")).all()).toHaveLength(0);
    expect(await db.select().from(vetoes).where(eq(vetoes.gameId, "g1")).all()).toHaveLength(0);
    expect(await db.select().from(swipes).where(eq(swipes.gameId, "g1")).all()).toHaveLength(0);
    expect(await db.select().from(pitches).where(eq(pitches.gameId, "g1")).all()).toHaveLength(0);
    expect(await db.select().from(screenshots).where(eq(screenshots.gameId, "g1")).all()).toHaveLength(0);
    expect(existsSync(mediaDir)).toBe(false);
    expect(existsSync(otherFile)).toBe(true);
    expect(
      (await db.select().from(appCounters).where(eq(appCounters.name, "media_bytes")).get())
        ?.value,
    ).toBe(7);

    expect(await db.select().from(games).where(eq(games.id, "g2")).get()).toBeDefined();
    expect(await db.select().from(casts).where(eq(casts.gameId, "g2")).all()).toHaveLength(1);
    expect(await db.select().from(vetoes).where(eq(vetoes.gameId, "g2")).all()).toHaveLength(1);
    expect(await db.select().from(swipes).where(eq(swipes.gameId, "g2")).all()).toHaveLength(1);
    expect(await db.select().from(pitches).where(eq(pitches.gameId, "g2")).all()).toHaveLength(1);
    expect(await db.select().from(screenshots).where(eq(screenshots.gameId, "g2")).all()).toHaveLength(1);

    const round = await db.select().from(rounds).where(eq(rounds.id, "r1")).get();
    expect(round?.status).toBe("open");
    const standingsRound = await db.select().from(rounds).where(eq(rounds.id, "rDone")).get();
    expect(standingsRound?.standingsJson).toContain("g1");

    await expect(getGameFor(db, "u1", "g1")).rejects.toThrow(/game not found/i);
  });

  it("leaves the game row intact when media removal fails so deletion can be retried", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, { id: "g1" });

    await expect(
      deleteGameFor(db, "g1", {
        removeMedia: async () => {
          throw new Error("media removal failed");
        },
      }),
    ).rejects.toThrow(/media removal failed/);
    expect(await db.select().from(games).where(eq(games.id, "g1")).get()).toBeDefined();

    await deleteGameFor(db, "g1");
    expect(await db.select().from(games).where(eq(games.id, "g1")).get()).toBeUndefined();
  });

  it("keeps a retryable row when the DB delete fails after media removal", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, { id: "g1" });
    db.insert(screenshots)
      .values({
        id: "s1",
        gameId: "g1",
        filename: "shot.webp",
        bytes: 5,
        caption: "",
        uploadedBy: "u1",
        createdAt: atMinutes(1),
      })
      .run();
    await saveMedia("g1", "shot.webp", "image/webp", new Uint8Array(5));
    const mediaFile = join(tempDir, "media", "g1", "shot.webp");
    db.run(sql`
      CREATE TRIGGER fail_game_delete BEFORE DELETE ON games
      BEGIN SELECT RAISE(ABORT, 'delete failed'); END
    `);

    await expect(deleteGameFor(db, "g1")).rejects.toThrow();
    expect(await db.select().from(games).where(eq(games.id, "g1")).get()).toBeDefined();
    expect(await db.select().from(screenshots).all()).toHaveLength(1);
    expect(existsSync(mediaFile)).toBe(false);

    db.run(sql`DROP TRIGGER fail_game_delete`);
    await deleteGameFor(db, "g1");
    expect(await db.select().from(games).where(eq(games.id, "g1")).get()).toBeUndefined();
    expect(await db.select().from(screenshots).all()).toHaveLength(0);
  });

  it("throws for a missing game and leaves media alone", async () => {
    const db = createTestDb();
    await expect(deleteGameFor(db, "missing")).rejects.toThrow(/game not found/i);
  });
});
