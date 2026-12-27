import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { inviteTokens, users } from "../../src/server/db/schema";
import {
  clearExpiredInviteTokens,
  countUsers,
  createInvite,
  createReInvite,
  INVALID_INVITE_MESSAGE,
  ensureSetupInviteToken,
  joinWithInviteToken,
  listInviteTokenDTOs,
  validateInviteToken,
} from "../../src/server/auth/invites";
import { createSessionToken, resolveSession } from "../../src/server/auth/session";
import { SETUP_TOKEN_LENGTH } from "../../src/lib/config";
import { BadRequestError } from "../../src/server/errors";

const DAY_MS = 24 * 60 * 60 * 1000;
const SETUP_TOKEN = "bootstrap-token-0123456789abcdef";
const ENV_SETUP_TOKEN = "env-bootstrap-token-0123456789abcdef";

function firstUser(db: ReturnType<typeof createTestDb>, now = new Date()) {
  return joinWithInviteToken(db, SETUP_TOKEN, "Alex", {
    env: { SETUP_INVITE_TOKEN: SETUP_TOKEN },
    now,
  });
}

describe("invite tokens", () => {
  it("accepts a valid invite token and marks it used", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = firstUser(db, now);
    const invite = createInvite(db, admin.id, { now });

    expect(validateInviteToken(db, invite.id, now, {})).toEqual({
      valid: true,
      message: null,
      reservedName: null,
    });

    const joined = joinWithInviteToken(db, invite.id, "  Sam  ", { env: {}, now });

    expect(joined.name).toBe("Sam");
    expect(joined.isAdmin).toBe(false);
    expect(joined.inviteTokenId).toBe(invite.id);

    const row = db.select().from(inviteTokens).where(eq(inviteTokens.id, invite.id)).get();
    expect(row?.usedBy).toBe(joined.id);
    expect(validateInviteToken(db, invite.id, now, {})).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
  });

  it("rejects a used invite token", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = firstUser(db, now);
    const invite = createInvite(db, admin.id, { now });
    joinWithInviteToken(db, invite.id, "Sam", { env: {}, now });

    expect(() => joinWithInviteToken(db, invite.id, "Jordan", { env: {}, now })).toThrow(
      /not valid or is no longer available/,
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
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
    expect(() => joinWithInviteToken(db, invite.id, "Sam", { env: {}, now: later })).toThrow(
      /not valid or is no longer available/,
    );
  });

  it("rejects an unknown invite token", () => {
    const db = createTestDb();
    firstUser(db);
    expect(validateInviteToken(db, "not-a-real-token")).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
    expect(() => joinWithInviteToken(db, "not-a-real-token", "Sam")).toThrow(/not valid or is no longer available/);
    expect(validateInviteToken(db, "   ")).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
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
  it("marks expected invite rejections as HTTP 400", () => {
    const db = createTestDb();
    try {
      joinWithInviteToken(db, "missing-token", "Sam", { env: {}, now: new Date() });
      throw new Error("expected join to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestError);
      expect(error).toMatchObject({ status: 400 });
    }
  });
});

describe("setup token bootstrap", () => {
  it("accepts SETUP_INVITE_TOKEN while no users exist and marks it used by creating the first user", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const env = { SETUP_INVITE_TOKEN: ENV_SETUP_TOKEN };

    const bootstrap = ensureSetupInviteToken(db, { env, now });
    expect(bootstrap).toEqual({ token: ENV_SETUP_TOKEN, source: "env", created: false });
    expect(db.select().from(inviteTokens).all()).toHaveLength(0);
    expect(validateInviteToken(db, ENV_SETUP_TOKEN, now, env)).toEqual({
      valid: true,
      message: null,
      reservedName: null,
    });

    const admin = joinWithInviteToken(db, ENV_SETUP_TOKEN, "Alex", { env, now });
    expect(admin.isAdmin).toBe(true);
    expect(admin.inviteTokenId).toBe(ENV_SETUP_TOKEN);

    const audit = db.select().from(inviteTokens).where(eq(inviteTokens.id, ENV_SETUP_TOKEN)).get();
    expect(audit?.usedBy).toBe(admin.id);

    expect(validateInviteToken(db, ENV_SETUP_TOKEN, now, env)).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
    expect(() => joinWithInviteToken(db, ENV_SETUP_TOKEN, "Sam", { env, now })).toThrow(
      /not valid or is no longer available/,
    );
    expect(ensureSetupInviteToken(db, { env, now })).toBeNull();
  });

  it("rejects a short operator-provided setup token", () => {
    const db = createTestDb();
    expect(() =>
      ensureSetupInviteToken(db, {
        env: { SETUP_INVITE_TOKEN: "too-short" },
        now: new Date("2026-01-10T12:00:00Z"),
      }),
    ).toThrow(/at least 32/);
  });

  it("uses the same DB-first precedence for env-token validation and join", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const env = { SETUP_INVITE_TOKEN: ENV_SETUP_TOKEN };
    db.insert(inviteTokens)
      .values({
        id: ENV_SETUP_TOKEN,
        createdBy: "setup",
        usedBy: "deleted-user",
        reservedFor: null,
        expiresAt: new Date(now.getTime() + DAY_MS),
        createdAt: now,
      })
      .run();

    expect(countUsers(db)).toBe(0);
    expect(validateInviteToken(db, ENV_SETUP_TOKEN, now, env)).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
    expect(() => joinWithInviteToken(db, ENV_SETUP_TOKEN, "Alex", { env, now })).toThrow(
      BadRequestError,
    );
  });

  it("invalidates an unused generated token when an env token is configured", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const generated = ensureSetupInviteToken(db, { env: {}, now });
    expect(generated).not.toBeNull();

    const configured = ensureSetupInviteToken(db, {
      env: { SETUP_INVITE_TOKEN: ENV_SETUP_TOKEN },
      now,
    });

    expect(configured?.token).toBe(ENV_SETUP_TOKEN);
    expect(db.select().from(inviteTokens).all()).toHaveLength(0);
    expect(validateInviteToken(db, generated!.token, now, {})).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
  });

  it("generates a 24h setup token when the env token is unset and no users exist", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");

    const first = ensureSetupInviteToken(db, { env: {}, now });
    expect(first).not.toBeNull();
    expect(first?.source).toBe("generated");
    expect(first?.created).toBe(true);
    expect(first?.token).toHaveLength(SETUP_TOKEN_LENGTH);
    expect(SETUP_TOKEN_LENGTH).toBe(48);

    const row = db.select().from(inviteTokens).where(eq(inviteTokens.id, first!.token)).get();
    expect(row?.createdBy).toBe("setup");
    expect(row?.usedBy).toBeNull();
    expect(row?.expiresAt.getTime()).toBe(now.getTime() + DAY_MS);

    const second = ensureSetupInviteToken(db, { env: {}, now: new Date(now.getTime() + 1000) });
    expect(second).toEqual({ token: first!.token, source: "generated", created: false });

    expect(validateInviteToken(db, first!.token, new Date(now.getTime() + 25 * 60 * 60 * 1000), {})).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });

    const admin = joinWithInviteToken(db, first!.token, "Alex", { env: {}, now });
    expect(admin.isAdmin).toBe(true);
    expect(ensureSetupInviteToken(db, { env: {}, now })).toBeNull();
  });

  it("replaces short or expired generated tokens and prunes extra active tokens", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    db.insert(inviteTokens)
      .values([
        {
          id: "short",
          createdBy: "setup",
          usedBy: null,
          reservedFor: null,
          expiresAt: new Date(now.getTime() + DAY_MS),
          createdAt: now,
        },
        {
          id: "x".repeat(SETUP_TOKEN_LENGTH),
          createdBy: "setup",
          usedBy: null,
          reservedFor: null,
          expiresAt: new Date(now.getTime() - 1),
          createdAt: now,
        },
      ])
      .run();

    const replacement = ensureSetupInviteToken(db, { env: {}, now });
    expect(replacement?.created).toBe(true);
    expect(replacement?.token).toHaveLength(SETUP_TOKEN_LENGTH);
    expect(db.select().from(inviteTokens).all().map((row) => row.id)).toEqual([replacement!.token]);

    const extra = "y".repeat(SETUP_TOKEN_LENGTH);
    db.insert(inviteTokens)
      .values({
        id: extra,
        createdBy: "setup",
        usedBy: null,
        reservedFor: null,
        expiresAt: new Date(now.getTime() + DAY_MS),
        createdAt: now,
      })
      .run();
    const pruned = ensureSetupInviteToken(db, { env: {}, now });
    expect(pruned?.created).toBe(false);
    expect(db.select().from(inviteTokens).all()).toHaveLength(1);
    expect(db.select().from(inviteTokens).all()[0]?.id).toBe(pruned!.token);
  });

  it("rejects and removes an unused setup row once users exist", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    firstUser(db, now);
    const staleToken = "s".repeat(SETUP_TOKEN_LENGTH);
    db.insert(inviteTokens)
      .values({
        id: staleToken,
        createdBy: "setup",
        usedBy: null,
        reservedFor: null,
        expiresAt: new Date(now.getTime() + DAY_MS),
        createdAt: now,
      })
      .run();

    expect(validateInviteToken(db, staleToken, now, {})).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
    expect(() => joinWithInviteToken(db, staleToken, "Mallory", { env: {}, now })).toThrow(
      BadRequestError,
    );
    expect(ensureSetupInviteToken(db, { env: {}, now })).toBeNull();
    expect(db.select().from(inviteTokens).where(eq(inviteTokens.id, staleToken)).get()).toBeUndefined();
  });

  it("removes other unused setup rows when the first user joins", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const generated = ensureSetupInviteToken(db, { env: {}, now });
    const extraToken = "e".repeat(SETUP_TOKEN_LENGTH);
    db.insert(inviteTokens)
      .values({
        id: extraToken,
        createdBy: "setup",
        usedBy: null,
        reservedFor: null,
        expiresAt: new Date(now.getTime() + DAY_MS),
        createdAt: now,
      })
      .run();

    const admin = joinWithInviteToken(db, generated!.token, "Alex", { env: {}, now });

    expect(admin.isAdmin).toBe(true);
    expect(db.select().from(inviteTokens).where(eq(inviteTokens.id, extraToken)).get()).toBeUndefined();
    expect(
      db.select().from(inviteTokens).where(eq(inviteTokens.id, generated!.token)).get()?.usedBy,
    ).toBe(admin.id);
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

describe("re-invite links", () => {
  it("signs an existing member back in, revokes older cookies, and creates no user", async () => {
    const previousSecret = process.env.SESSION_SECRET;
    process.env.SESSION_SECRET = "re-invite-test-secret-0123456789abcdef";
    try {
      const db = createTestDb();
      const now = new Date("2026-01-10T12:00:00Z");
      const admin = firstUser(db, now);
      const invite = createInvite(db, admin.id, { now });
      const sam = joinWithInviteToken(db, invite.id, "Sam", { env: {}, now });
      const oldToken = await createSessionToken(sam);
      const before = countUsers(db);

      const reInvite = createReInvite(db, admin.id, sam.id, { now });
      expect(reInvite.reservedFor).toBe(sam.id);
      expect(validateInviteToken(db, reInvite.id, now, {})).toEqual({
        valid: true,
        message: null,
        reservedName: "Sam",
      });

      const again = joinWithInviteToken(db, reInvite.id, "anything", { env: {}, now });
      expect(again.id).toBe(sam.id);
      expect(again.name).toBe("Sam");
      expect(again.isAdmin).toBe(false);
      expect(again.sessionVersion).toBe(sam.sessionVersion + 1);
      expect(countUsers(db)).toBe(before);
      expect(await resolveSession(db, oldToken)).toBeNull();
      expect(await resolveSession(db, await createSessionToken(again))).toMatchObject({
        id: sam.id,
        sessionVersion: again.sessionVersion,
      });

      const row = db.select().from(inviteTokens).where(eq(inviteTokens.id, reInvite.id)).get();
      expect(row?.usedBy).toBe(sam.id);
      expect(() => joinWithInviteToken(db, reInvite.id, "Sam", { env: {}, now })).toThrow(
        /not valid or is no longer available/,
      );
    } finally {
      if (previousSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = previousSecret;
    }
  });

  it("rejects a re-invite for an unknown member", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = firstUser(db, now);
    expect(() => createReInvite(db, admin.id, "no-such-user", { now })).toThrow(
      /does not exist/,
    );
  });

  it("expires like a plain invite and lists the reserved member", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = firstUser(db, now);
    const invite = createInvite(db, admin.id, { now });
    const sam = joinWithInviteToken(db, invite.id, "Sam", { env: {}, now });

    const reInvite = createReInvite(db, admin.id, sam.id, { now });
    const later = new Date(now.getTime() + 8 * DAY_MS);
    expect(validateInviteToken(db, reInvite.id, later, {})).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
    expect(() => joinWithInviteToken(db, reInvite.id, "Sam", { env: {}, now: later })).toThrow(
      /not valid or is no longer available/,
    );

    const listed = listInviteTokenDTOs(db, later).find((item) => item.token === reInvite.id);
    expect(listed?.reservedFor).toBe(sam.id);
    expect(listed?.reservedForName).toBe("Sam");
  });
});

describe("duplicate names on plain invites", () => {
  it("rejects joining with an existing member's name, case-insensitively", () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = firstUser(db, now);
    const invite = createInvite(db, admin.id, { now });
    const sam = joinWithInviteToken(db, invite.id, "Sam", { env: {}, now });
    expect(countUsers(db)).toBe(2);

    const invite2 = createInvite(db, admin.id, { now });
    expect(() => joinWithInviteToken(db, invite2.id, "sam", { env: {}, now })).toThrow(
      /already in the group/,
    );
    expect(() => joinWithInviteToken(db, invite2.id, sam.name, { env: {}, now })).toThrow(
      /re-invite/,
    );
    expect(countUsers(db)).toBe(2);

    const stillActive = db.select().from(inviteTokens).where(eq(inviteTokens.id, invite2.id)).get();
    expect(stillActive?.usedBy).toBeNull();
  });
});
