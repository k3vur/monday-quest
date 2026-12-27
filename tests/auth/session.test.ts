import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { SignJWT } from "jose";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { users } from "../../src/server/db/schema";
import { SESSION_TTL_DAYS } from "../../src/lib/config";
import {
  createSessionToken,
  ForbiddenError,
  requireAdminUser,
  requireSession,
  requireSessionUser,
  resolveSession,
  UnauthorizedError,
  verifySessionToken,
} from "../../src/server/auth/session";
import { incrementSessionVersion } from "../../src/server/auth/users";

const SECRET = "test-session-secret-0123456789ab";

beforeAll(() => {
  process.env.SESSION_SECRET = SECRET;
});

const DAY_MS = 24 * 60 * 60 * 1000;

afterEach(() => {
  delete process.env.LEGACY_SESSION_GRACE_UNTIL;
});

async function createLegacyToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ name: "Alex" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject("user-1")
    .setIssuedAt(now)
    .setExpirationTime(now + 3600)
    .sign(new TextEncoder().encode(SECRET));
}

function dbWithLegacyUser() {
  const db = createTestDb();
  db.insert(users)
    .values({ id: "user-1", name: "Alex", isAdmin: false, createdAt: new Date() })
    .run();
  return db;
}

describe("session tokens", () => {
  it("creates a JWT that verifies to the same user and session version", async () => {
    const token = await createSessionToken({ id: "user-1", name: "Alex", sessionVersion: 0 });
    const payload = await verifySessionToken(token);
    expect(payload).toEqual({ sub: "user-1", name: "Alex", sessionVersion: 0 });
  });

  it("rejects tampered tokens", async () => {
    const token = await createSessionToken({ id: "user-1", name: "Alex", sessionVersion: 0 });
    expect(await verifySessionToken(`${token}x`)).toBeNull();
    expect(await verifySessionToken("not-a-jwt")).toBeNull();
  });

  it("rejects expired tokens", async () => {
    const past = new Date(Date.now() - (SESSION_TTL_DAYS + 1) * DAY_MS);
    const token = await createSessionToken(
      { id: "user-1", name: "Alex", sessionVersion: 0 },
      past,
    );
    expect(await verifySessionToken(token)).toBeNull();
  });

  it("rejects legacy tokens without an explicit grace window", async () => {
    const token = await createLegacyToken();
    expect(await verifySessionToken(token)).toEqual({
      sub: "user-1",
      name: "Alex",
      sessionVersion: null,
    });
    expect(await resolveSession(dbWithLegacyUser(), token)).toBeNull();
  });

  it("accepts a legacy token only during grace and only at version zero", async () => {
    const db = dbWithLegacyUser();
    const token = await createLegacyToken();
    process.env.LEGACY_SESSION_GRACE_UNTIL = new Date(Date.now() + 60_000).toISOString();
    expect(await resolveSession(db, token)).toMatchObject({ id: "user-1", sessionVersion: 0 });

    await incrementSessionVersion(db, "user-1");
    expect(await resolveSession(db, token)).toBeNull();
  });

  it("rejects a legacy token after the grace window expires", async () => {
    process.env.LEGACY_SESSION_GRACE_UNTIL = new Date(Date.now() - 1).toISOString();
    expect(await resolveSession(dbWithLegacyUser(), await createLegacyToken())).toBeNull();
  });

  it("round-trips a session cookie token back to the current db user", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    db.insert(users)
      .values([
        { id: "admin-1", name: "Alex", isAdmin: true, inviteTokenId: null, createdAt: now },
        { id: "member-1", name: "Sam", isAdmin: false, inviteTokenId: null, createdAt: now },
      ])
      .run();

    const adminToken = await createSessionToken({
      id: "admin-1",
      name: "Alex",
      sessionVersion: 0,
    });
    const memberToken = await createSessionToken({
      id: "member-1",
      name: "Sam",
      sessionVersion: 0,
    });
    expect(await resolveSession(db, adminToken)).toEqual({
      id: "admin-1",
      name: "Alex",
      isAdmin: true,
      sessionVersion: 0,
    });
    expect(await resolveSession(db, memberToken)).toEqual({
      id: "member-1",
      name: "Sam",
      isAdmin: false,
      sessionVersion: 0,
    });
  });

  it("returns null for missing tokens and unknown users", async () => {
    const db = createTestDb();
    expect(await resolveSession(db, undefined)).toBeNull();
    const ghostToken = await createSessionToken({
      id: "ghost",
      name: "Ghost",
      sessionVersion: 0,
    });
    expect(await resolveSession(db, ghostToken)).toBeNull();
  });

  it("rejects a token after the user's session version changes", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    db.insert(users)
      .values({ id: "member-1", name: "Sam", isAdmin: false, createdAt: now })
      .run();
    const oldToken = await createSessionToken({
      id: "member-1",
      name: "Sam",
      sessionVersion: 0,
    });

    await incrementSessionVersion(db, "member-1");

    expect(await resolveSession(db, oldToken)).toBeNull();
    expect((await db.select().from(users).where(eq(users.id, "member-1")).get())?.sessionVersion).toBe(1);
    const newToken = await createSessionToken({
      id: "member-1",
      name: "Sam",
      sessionVersion: 1,
    });
    expect(await resolveSession(db, newToken)).toMatchObject({
      id: "member-1",
      sessionVersion: 1,
    });
  });

  it("increments an existing user's session version", async () => {
    const db = createTestDb();
    db.insert(users)
      .values({ id: "user-1", name: "Alex", isAdmin: false, sessionVersion: 2, createdAt: new Date() })
      .run();

    await expect(incrementSessionVersion(db, "user-1")).resolves.toBeUndefined();
    expect((await db.select().from(users).where(eq(users.id, "user-1")).get())?.sessionVersion).toBe(3);
  });

  it("rejects bumping the session version of an unknown user", async () => {
    const db = createTestDb();
    await expect(incrementSessionVersion(db, "no-such-user")).rejects.toThrow("User not found.");
  });
});

describe("session guards", () => {
  it("requireSession throws a 401 error when there is no session", async () => {
    await expect(requireSession()).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(requireSession()).rejects.toMatchObject({ status: 401 });
  });

  it("requireSessionUser throws a 401 error for null", () => {
    expect(() => requireSessionUser(null)).toThrow(UnauthorizedError);
    try {
      requireSessionUser(null);
    } catch (error) {
      expect(error).toMatchObject({ status: 401 });
    }
  });

  it("requireAdminUser rejects non-admins with a 403 error", () => {
    expect(
      requireAdminUser({ id: "u1", name: "Alex", isAdmin: true, sessionVersion: 0 }),
    ).toEqual({ id: "u1", name: "Alex", isAdmin: true, sessionVersion: 0 });
    expect(() =>
      requireAdminUser({ id: "u2", name: "Sam", isAdmin: false, sessionVersion: 0 }),
    ).toThrow(ForbiddenError);
    try {
      requireAdminUser({ id: "u2", name: "Sam", isAdmin: false, sessionVersion: 0 });
    } catch (error) {
      expect(error).toMatchObject({ status: 403 });
    }
  });
});
