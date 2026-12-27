import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { inviteTokens, users } from "../../src/server/db/schema";
import {
  clearExpiredInviteTokens,
  countUsers,
  createInvite,
  ensureSetupInviteToken,
  joinWithInviteToken,
  listInviteTokenDTOs,
  validateInviteToken,
} from "../../src/server/auth/invites";

const DAY_MS = 24 * 60 * 60 * 1000;

function firstUser(db: ReturnType<typeof createTestDb>, now = new Date()) {
  return joinWithInviteToken(db, "bootstrap-token", "Alex", {
    env: { SETUP_INVITE_TOKEN: "bootstrap-token" },
    now,
  });
}

describe("invite tokens", () => {
  it("accepts a valid invite token and marks it used", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = firstUser(db, now);
    const invite = createInvite(db, admin.id, { now });

    expect(validateInviteToken(db, invite.id, now, {})).toEqual({ valid: true, message: null });

    const joined = joinWithInviteToken(db, invite.id, "  Sam  ", { env: {}, now });

    expect(joined.name).toBe("Sam");
    expect(joined.isAdmin).toBe(false);
    expect(joined.inviteTokenId).toBe(invite.id);

    const row = db.select().from(inviteTokens).where(eq(inviteTokens.id, invite.id)).get();
    expect(row?.usedBy).toBe(joined.id);
    expect(validateInviteToken(db, invite.id, now, {})).toEqual({
      valid: false,
      message: "This invite link has already been used.",
    });
  });

  it("rejects a used invite token", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = firstUser(db, now);
    const invite = createInvite(db, admin.id, { now });
    joinWithInviteToken(db, invite.id, "Sam", { env: {}, now });

    expect(() => joinWithInviteToken(db, invite.id, "Jordan", { env: {}, now })).toThrow(
      /already been used/,
    );
  });

  it("rejects an expired invite token", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = firstUser(db, now);
    const invite = createInvite(db, admin.id, { now });
    const later = new Date(now.getTime() + 8 * DAY_MS);

    expect(validateInviteToken(db, invite.id, later, {})).toEqual({
      valid: false,
      message: "This invite link has expired. Ask the group for a new one.",
    });
    expect(() => joinWithInviteToken(db, invite.id, "Sam", { env: {}, now: later })).toThrow(
      /expired/,
    );
  });

  it("rejects an unknown invite token", () => {
    const db = createTestDb();
    firstUser(db);
    expect(validateInviteToken(db, "not-a-real-token")).toEqual({
      valid: false,
      message: "This invite link is not valid.",
    });
    expect(() => joinWithInviteToken(db, "not-a-real-token", "Sam")).toThrow(/not valid/);
    expect(validateInviteToken(db, "   ")).toEqual({
      valid: false,
      message: "This invite link is not valid.",
    });
  });

  it("rejects an empty name", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = firstUser(db, now);
    const invite = createInvite(db, admin.id, { now });
    expect(() => joinWithInviteToken(db, invite.id, "   ", { env: {}, now })).toThrow(/pick a name/i);
  });

  it("makes the first user ever an admin and later users members", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = firstUser(db, now);
    expect(admin.isAdmin).toBe(true);

    const invite = createInvite(db, admin.id, { now });
    const member = joinWithInviteToken(db, invite.id, "Sam", { env: {}, now });
    expect(member.isAdmin).toBe(false);
    expect(countUsers(db)).toBe(2);

    const rows = db.select().from(users).all();
    expect(rows.filter((user) => user.isAdmin)).toHaveLength(1);
  });
});

describe("setup token bootstrap", () => {
  it("accepts SETUP_INVITE_TOKEN while no users exist and marks it used by creating the first user", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const env = { SETUP_INVITE_TOKEN: "env-bootstrap-token" };

    const bootstrap = ensureSetupInviteToken(db, { env, now });
    expect(bootstrap).toEqual({ token: "env-bootstrap-token", source: "env", created: false });
    expect(db.select().from(inviteTokens).all()).toHaveLength(0);
    expect(validateInviteToken(db, "env-bootstrap-token", now, env)).toEqual({
      valid: true,
      message: null,
    });

    const admin = joinWithInviteToken(db, "env-bootstrap-token", "Alex", { env, now });
    expect(admin.isAdmin).toBe(true);
    expect(admin.inviteTokenId).toBe("env-bootstrap-token");

    const audit = db.select().from(inviteTokens).where(eq(inviteTokens.id, "env-bootstrap-token")).get();
    expect(audit?.usedBy).toBe(admin.id);

    expect(validateInviteToken(db, "env-bootstrap-token", now, env)).toEqual({
      valid: false,
      message: "This invite link has already been used.",
    });
    expect(() => joinWithInviteToken(db, "env-bootstrap-token", "Sam", { env, now })).toThrow(
      /already been used/,
    );
    expect(ensureSetupInviteToken(db, { env, now })).toBeNull();
  });

  it("generates a 24h setup token when the env token is unset and no users exist", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");

    const first = ensureSetupInviteToken(db, { env: {}, now });
    expect(first).not.toBeNull();
    expect(first?.source).toBe("generated");
    expect(first?.created).toBe(true);

    const row = db.select().from(inviteTokens).where(eq(inviteTokens.id, first!.token)).get();
    expect(row?.createdBy).toBe("setup");
    expect(row?.usedBy).toBeNull();
    expect(row?.expiresAt.getTime()).toBe(now.getTime() + DAY_MS);

    const second = ensureSetupInviteToken(db, { env: {}, now: new Date(now.getTime() + 1000) });
    expect(second).toEqual({ token: first!.token, source: "generated", created: false });

    expect(validateInviteToken(db, first!.token, new Date(now.getTime() + 25 * 60 * 60 * 1000), {})).toEqual({
      valid: false,
      message: "This invite link has expired. Ask the group for a new one.",
    });

    const admin = joinWithInviteToken(db, first!.token, "Alex", { env: {}, now });
    expect(admin.isAdmin).toBe(true);
    expect(ensureSetupInviteToken(db, { env: {}, now })).toBeNull();
  });

  it("returns null from ensureSetupInviteToken once users exist", () => {
    const db = createTestDb();
    firstUser(db);
    expect(ensureSetupInviteToken(db, { env: {}, now: new Date() })).toBeNull();
  });
});

describe("invite administration", () => {
  it("creates, lists and clears expired invite tokens", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = firstUser(db, now);

    const active = createInvite(db, admin.id, { now });
    const expired = createInvite(db, admin.id, { now, ttlDays: -1 });
    const used = createInvite(db, admin.id, { now });
    joinWithInviteToken(db, used.id, "Sam", { env: {}, now });
    const member = db.select().from(users).where(eq(users.name, "Sam")).get();
    expect(member).toBeDefined();

    const list = listInviteTokenDTOs(db, now);
    const byToken = new Map(list.map((item) => [item.token, item]));
    expect(byToken.get(active.id)?.status).toBe("active");
    expect(byToken.get(expired.id)?.status).toBe("expired");
    expect(byToken.get(used.id)?.status).toBe("used");
    expect(byToken.get(used.id)?.usedBy).toBe(member!.id);
    expect(byToken.get(used.id)?.usedByName).toBe("Sam");
    expect(byToken.get(active.id)?.expiresAt).toBe(new Date(now.getTime() + 7 * DAY_MS).toISOString());

    const removed = clearExpiredInviteTokens(db, now);
    expect(removed).toBe(1);
    const remaining = listInviteTokenDTOs(db, now).map((item) => item.token);
    expect(remaining).toContain(active.id);
    expect(remaining).toContain(used.id);
    expect(remaining).not.toContain(expired.id);
  });
});
