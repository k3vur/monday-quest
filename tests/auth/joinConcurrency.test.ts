import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { inviteTokens, users } from "../../src/server/db/schema";
import {
  INVALID_INVITE_MESSAGE,
  createInvite,
  joinWithInviteToken,
} from "../../src/server/auth/invites";
import { SETUP_TOKEN_LENGTH } from "../../src/lib/config";
import { BadRequestError } from "../../src/server/errors";

const NOW = new Date("2026-01-10T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const ENV = { SETUP_INVITE_TOKEN: "e".repeat(40) };

// These tests rely on the deterministic interleaving of Promise.allSettled:
// with the synchronous better-sqlite3 driver each `await` yields one
// microtask tick, so two concurrent joins advance in lockstep through the
// guarded statements. The guards (not the scheduling) decide the winner.
async function settle<T>(promises: Promise<T>[]) {
  const results = await Promise.allSettled(promises);
  const fulfilled = results.filter(
    (r): r is PromiseFulfilledResult<Awaited<T>> => r.status === "fulfilled",
  );
  const rejected = results.filter(
    (r): r is PromiseRejectedResult => r.status === "rejected",
  );
  return { fulfilled, rejected };
}

describe("concurrent joins", () => {
  it("lets exactly one of two concurrent joins with the same single-use token succeed", async () => {
    const db = createTestDb();
    const admin = await joinWithInviteToken(db, ENV.SETUP_INVITE_TOKEN, "Alex", {
      env: ENV,
      now: NOW,
    });
    const invite = await createInvite(db, admin.id, { now: NOW });

    const { fulfilled, rejected } = await settle([
      joinWithInviteToken(db, invite.id, "Sam", { env: {}, now: NOW }),
      joinWithInviteToken(db, invite.id, "Jordan", { env: {}, now: NOW }),
    ]);

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const error = rejected[0]!.reason;
    expect(error).toBeInstanceOf(BadRequestError);
    expect((error as BadRequestError).message).toBe(INVALID_INVITE_MESSAGE);

    const members = await db.select().from(users).all();
    expect(members).toHaveLength(2); // Alex + the single winner
    const token = await db.select().from(inviteTokens).where(eq(inviteTokens.id, invite.id)).get();
    expect(token?.usedBy).toBe(fulfilled[0]!.value.id);
  });

  it("rejects the loser of two concurrent first joins with the same name, case-insensitively", async () => {
    const db = createTestDb();

    const { fulfilled, rejected } = await settle([
      joinWithInviteToken(db, ENV.SETUP_INVITE_TOKEN, "Alex", { env: ENV, now: NOW }),
      joinWithInviteToken(db, ENV.SETUP_INVITE_TOKEN, "aLeX", { env: ENV, now: NOW }),
    ]);

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toBeInstanceOf(BadRequestError);

    const members = await db.select().from(users).all();
    expect(members).toHaveLength(1);
    expect(members[0]!.name).toBe("Alex");
    expect(members[0]!.isAdmin).toBe(true);
  });

  it("makes only one of two concurrent different-name first joins an admin", async () => {
    const db = createTestDb();

    const { fulfilled, rejected } = await settle([
      joinWithInviteToken(db, ENV.SETUP_INVITE_TOKEN, "Alex", { env: ENV, now: NOW }),
      joinWithInviteToken(db, ENV.SETUP_INVITE_TOKEN, "Jordan", { env: ENV, now: NOW }),
    ]);

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toBeInstanceOf(BadRequestError);

    const members = await db.select().from(users).all();
    expect(members).toHaveLength(1);
    expect(members.filter((member) => member.isAdmin)).toHaveLength(1);
  });

  it("rejects a second concurrent first join through a different setup token and keeps it unused", async () => {
    const db = createTestDb();
    // Abnormal-but-possible state: two unused setup rows.
    const setupA = "a".repeat(SETUP_TOKEN_LENGTH);
    const setupB = "b".repeat(SETUP_TOKEN_LENGTH);
    await db
      .insert(inviteTokens)
      .values([
        {
          id: setupA,
          createdBy: "setup",
          usedBy: null,
          reservedFor: null,
          expiresAt: new Date(NOW.getTime() + DAY_MS),
          createdAt: NOW,
        },
        {
          id: setupB,
          createdBy: "setup",
          usedBy: null,
          reservedFor: null,
          expiresAt: new Date(NOW.getTime() + DAY_MS),
          createdAt: NOW,
        },
      ])
      .run();

    const { fulfilled, rejected } = await settle([
      joinWithInviteToken(db, setupA, "Alex", { env: {}, now: NOW }),
      joinWithInviteToken(db, setupB, "Jordan", { env: {}, now: NOW }),
    ]);

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]!.reason).toBeInstanceOf(BadRequestError);
    expect((rejected[0]!.reason as BadRequestError).message).toBe(INVALID_INVITE_MESSAGE);

    const members = await db.select().from(users).all();
    expect(members).toHaveLength(1);
    expect(members[0]!.isAdmin).toBe(true);

    // The losing setup row is back to unused, like the transactional behavior.
    const tokenB = await db.select().from(inviteTokens).where(eq(inviteTokens.id, setupB)).get();
    expect(tokenB?.usedBy).toBeNull();
  });

  it("keeps the invite active when two concurrent joins with different tokens race on one name", async () => {
    const db = createTestDb();
    const admin = await joinWithInviteToken(db, ENV.SETUP_INVITE_TOKEN, "Alex", {
      env: ENV,
      now: NOW,
    });
    const inviteA = await createInvite(db, admin.id, { now: NOW });
    const inviteB = await createInvite(db, admin.id, { now: NOW });

    const { fulfilled, rejected } = await settle([
      joinWithInviteToken(db, inviteA.id, "Sam", { env: {}, now: NOW }),
      joinWithInviteToken(db, inviteB.id, "SAM", { env: {}, now: NOW }),
    ]);

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0]!.reason as BadRequestError).message).toMatch(/already in the group/);

    const members = await db.select().from(users).all();
    expect(members).toHaveLength(2);
    const tokenB = await db.select().from(inviteTokens).where(eq(inviteTokens.id, inviteB.id)).get();
    expect(tokenB?.usedBy).toBeNull();
  });
});
