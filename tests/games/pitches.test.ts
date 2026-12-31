import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { DB } from "../../src/server/db/client";
import { games, pitches, users } from "../../src/server/db/schema";
import {
  addPitchFor,
  deletePitchFor,
  editPitchFor,
  getGameFor,
} from "../../src/server/games/service";
import { createTestDb } from "../helpers/db";
import { atMinutes } from "../voting/helpers";

function seedUsers(db: DB): void {
  db.insert(users)
    .values([
      { id: "u1", name: "Alex", isAdmin: true, createdAt: atMinutes(0) },
      { id: "u2", name: "Sam", isAdmin: false, createdAt: atMinutes(0) },
      { id: "u3", name: "Jo", isAdmin: false, createdAt: atMinutes(0) },
    ])
    .run();
}

function seedGame(db: DB, id: string, createdBy: string, pitch = ""): void {
  db.insert(games)
    .values({
      id,
      title: id,
      status: "backlog",
      pitch,
      trailerYoutubeId: null,
      startedAt: null,
      finishedAt: null,
      createdBy,
      createdAt: atMinutes(0),
    })
    .run();
}

async function pitchRows(db: DB, gameId: string) {
  return await db.select().from(pitches).where(eq(pitches.gameId, gameId)).all();
}

describe("addPitchFor", () => {
  it("lets a non-creator add a pitch that shows up in getGameFor", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, "g1", "u1");

    const { id } = await addPitchFor(db, "u2", "g1", "It slaps.");
    const detail = await getGameFor(db, "u2", "g1");
    expect(detail.pitches).toEqual([
      {
        id,
        text: "It slaps.",
        authorName: "Sam",
        mine: true,
        createdAt: expect.any(String),
      },
    ]);
    expect((await getGameFor(db, "u3", "g1")).pitches[0]).toMatchObject({
      id,
      authorName: "Sam",
      mine: false,
    });
  });

  it("lets the game creator add a member pitch too", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, "g1", "u1", "Suggester's own pitch");

    const { id } = await addPitchFor(db, "u1", "g1", "One more angle from me");
    const rows = await pitchRows(db, "g1");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id, userId: "u1", text: "One more angle from me" });

    const detail = await getGameFor(db, "u1", "g1");
    expect(detail.pitch).toBe("Suggester's own pitch");
    expect(detail.pitches).toEqual([
      {
        id,
        text: "One more angle from me",
        authorName: "Alex",
        mine: true,
        createdAt: expect.any(String),
      },
    ]);
  });

  it("lets several members each pitch the same game, one per person", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, "g1", "u1");

    await addPitchFor(db, "u1", "g1", "Creator pitch");
    await addPitchFor(db, "u2", "g1", "Sam pitch");
    await addPitchFor(db, "u3", "g1", "Jo pitch");

    expect(await pitchRows(db, "g1")).toHaveLength(3);
    await expect(addPitchFor(db, "u1", "g1", "Creator second")).rejects.toThrow(
      /already added a pitch/i,
    );
    expect(await pitchRows(db, "g1")).toHaveLength(3);
  });

  it("rejects a second pitch by the same user", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, "g1", "u1");

    await addPitchFor(db, "u2", "g1", "First pitch");
    await expect(addPitchFor(db, "u2", "g1", "Second pitch")).rejects.toThrow(
      /already added a pitch/i,
    );
    expect(await pitchRows(db, "g1")).toHaveLength(1);
  });

  it("rejects a missing game", async () => {
    const db = createTestDb();
    seedUsers(db);
    await expect(addPitchFor(db, "u2", "missing", "Hi")).rejects.toThrow(/game not found/i);
  });
});

describe("editPitchFor", () => {
  it("lets the author edit text and sets editedAt", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, "g1", "u1");
    const { id } = await addPitchFor(db, "u2", "g1", "Before");

    await editPitchFor(db, "u2", id, "After");
    const row = await db.select().from(pitches).where(eq(pitches.id, id)).get();
    expect(row?.text).toBe("After");
    expect(row?.editedAt).toBeInstanceOf(Date);
  });

  it("rejects editing someone else's pitch", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, "g1", "u1");
    const { id } = await addPitchFor(db, "u2", "g1", "Sam's pitch");

    await expect(editPitchFor(db, "u3", id, "Hijack")).rejects.toThrow(/own pitch/i);
    const row = await db.select().from(pitches).where(eq(pitches.id, id)).get();
    expect(row?.text).toBe("Sam's pitch");
    expect(row?.editedAt).toBeNull();
  });

  it("rejects a missing pitch", async () => {
    const db = createTestDb();
    seedUsers(db);
    await expect(editPitchFor(db, "u2", "missing", "X")).rejects.toThrow(/pitch not found/i);
  });
});

describe("deletePitchFor", () => {
  it("lets the author delete their own pitch", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, "g1", "u1");
    const { id } = await addPitchFor(db, "u2", "g1", "Bye");

    await deletePitchFor(db, { id: "u2", name: "Sam", isAdmin: false, sessionVersion: 0 }, id);
    expect(await pitchRows(db, "g1")).toHaveLength(0);
  });

  it("rejects deleting someone else's pitch as a non-admin", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, "g1", "u1");
    const { id } = await addPitchFor(db, "u2", "g1", "Keep me");

    await expect(
      deletePitchFor(db, { id: "u3", name: "Jo", isAdmin: false, sessionVersion: 0 }, id),
    ).rejects.toThrow(/only the person who wrote a pitch or an admin/i);
    expect(await pitchRows(db, "g1")).toHaveLength(1);
  });

  it("lets an admin delete anyone's pitch", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, "g1", "u1");
    const { id } = await addPitchFor(db, "u2", "g1", "Admin removes me");

    await deletePitchFor(db, { id: "u1", name: "Alex", isAdmin: true, sessionVersion: 0 }, id);
    expect(await pitchRows(db, "g1")).toHaveLength(0);
  });

  it("rejects a missing pitch", async () => {
    const db = createTestDb();
    seedUsers(db);
    await expect(
      deletePitchFor(db, { id: "u1", name: "Alex", isAdmin: true, sessionVersion: 0 }, "missing"),
    ).rejects.toThrow(/pitch not found/i);
  });
});

describe("suggester's pitch separation", () => {
  it("keeps games.pitch separate and untouched by member pitches", async () => {
    const db = createTestDb();
    seedUsers(db);
    seedGame(db, "g1", "u1", "Suggester's original pitch");

    await addPitchFor(db, "u2", "g1", "Member pitch");

    const detail = await getGameFor(db, "u1", "g1");
    expect(detail.pitch).toBe("Suggester's original pitch");
    expect(detail.createdBy).toBe("Alex");
    expect(detail.createdById).toBe("u1");
    expect(detail.pitches).toHaveLength(1);
    expect(detail.pitches[0].text).toBe("Member pitch");
  });
});
