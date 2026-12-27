import { beforeAll, describe, expect, it } from "vitest";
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

beforeAll(() => {
  process.env.SESSION_SECRET = "test-session-secret-0123456789";
});

const DAY_MS = 24 * 60 * 60 * 1000;

describe("session tokens", () => {
  it("creates a JWT that verifies to the same user", async () => {
    const token = await createSessionToken({ id: "user-1", name: "Alex" });
    const payload = await verifySessionToken(token);
    expect(payload).toEqual({ sub: "user-1", name: "Alex" });
  });

  it("rejects tampered tokens", async () => {
    const token = await createSessionToken({ id: "user-1", name: "Alex" });
    expect(await verifySessionToken(`${token}x`)).toBeNull();
    expect(await verifySessionToken("not-a-jwt")).toBeNull();
  });

  it("rejects expired tokens", async () => {
    const past = new Date(Date.now() - (SESSION_TTL_DAYS + 1) * DAY_MS);
    const token = await createSessionToken({ id: "user-1", name: "Alex" }, past);
    expect(await verifySessionToken(token)).toBeNull();
  });

  it("round-trips a session cookie token back to the same user from the db", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    db.insert(users)
      .values({ id: "admin-1", name: "Alex", isAdmin: true, inviteTokenId: null, createdAt: now })
      .run();
    db.insert(users)
      .values({ id: "member-1", name: "Sam", isAdmin: false, inviteTokenId: null, createdAt: now })
      .run();

    const adminToken = await createSessionToken({ id: "admin-1", name: "Alex" });
    expect(await resolveSession(db, adminToken)).toEqual({ id: "admin-1", name: "Alex", isAdmin: true });

    const memberToken = await createSessionToken({ id: "member-1", name: "Sam" });
    expect(await resolveSession(db, memberToken)).toEqual({ id: "member-1", name: "Sam", isAdmin: false });
  });

  it("returns null for missing tokens and unknown users", async () => {
    const db = createTestDb();
    expect(await resolveSession(db, undefined)).toBeNull();
    const token = await createSessionToken({ id: "ghost", name: "Ghost" });
    expect(await resolveSession(db, token)).toBeNull();
  });
});

describe("session guards", () => {
  it("requireSession throws a 401 error when there is no session", async () => {
    await expect(requireSession()).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(requireSession()).rejects.toMatchObject({ status: 401 });
  });

  it("requireSessionUser throws a 401 error when there is no user", () => {
    expect(() => requireSessionUser(null)).toThrow(UnauthorizedError);
    try {
      requireSessionUser(null);
    } catch (error) {
      expect((error as UnauthorizedError).status).toBe(401);
    }
  });

  it("requireAdminUser rejects non-admins with a 403 error", () => {
    expect(requireAdminUser({ id: "u1", name: "Alex", isAdmin: true })).toEqual({
      id: "u1",
      name: "Alex",
      isAdmin: true,
    });
    expect(() => requireAdminUser({ id: "u2", name: "Sam", isAdmin: false })).toThrow(ForbiddenError);
    try {
      requireAdminUser({ id: "u2", name: "Sam", isAdmin: false });
    } catch (error) {
      expect((error as ForbiddenError).status).toBe(403);
    }
  });
});
