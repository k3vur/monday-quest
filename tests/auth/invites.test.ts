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

async function firstUser(db: ReturnType<typeof createTestDb>, now = new Date()) {
  return await joinWithInviteToken(db, SETUP_TOKEN, "Alex", {
    env: { SETUP_INVITE_TOKEN: SETUP_TOKEN },
    now,
  });
}

describe("invite tokens", () => {
  it("accepts a valid invite token and marks it used", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = await firstUser(db, now);
    const invite = await createInvite(db, admin.id, { now });

    expect(await validateInviteToken(db, invite.id, now, {})).toEqual({
      valid: true,
      message: null,
      reservedName: null,
    });

    const joined = await joinWithInviteToken(db, invite.id, "  Sam  ", { env: {}, now });

    expect(joined.name).toBe("Sam");
    expect(joined.isAdmin).toBe(false);
    expect(joined.inviteTokenId).toBe(invite.id);

    const row = await db.select().from(inviteTokens).where(eq(inviteTokens.id, invite.id)).get();
    expect(row?.usedBy).toBe(joined.id);
    expect(await validateInviteToken(db, invite.id, now, {})).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
  });

  it("rejects a used invite token", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = await firstUser(db, now);
    const invite = await createInvite(db, admin.id, { now });
    await joinWithInviteToken(db, invite.id, "Sam", { env: {}, now });

    await expect(joinWithInviteToken(db, invite.id, "Jordan", { env: {}, now })).rejects.toThrow(
      /not valid or is no longer available/,
    );
  });

  it("rejects an expired invite token", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = await firstUser(db, now);
    const invite = await createInvite(db, admin.id, { now });
    const later = new Date(now.getTime() + 8 * DAY_MS);

    expect(await validateInviteToken(db, invite.id, later, {})).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
    await expect(joinWithInviteToken(db, invite.id, "Sam", { env: {}, now: later })).rejects.toThrow(
      /not valid or is no longer available/,
    );
  });

  it("rejects an unknown invite token", async () => {
    const db = createTestDb();
    await firstUser(db);
    expect(await validateInviteToken(db, "not-a-real-token")).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
    await expect(joinWithInviteToken(db, "not-a-real-token", "Sam")).rejects.toThrow(/not valid or is no longer available/);
    expect(await validateInviteToken(db, "   ")).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
  });

  it("rejects an empty name", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = await firstUser(db, now);
    const invite = await createInvite(db, admin.id, { now });
    await expect(joinWithInviteToken(db, invite.id, "   ", { env: {}, now })).rejects.toThrow(/pick a name/i);
  });

  it("makes the first user ever an admin and later users members", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = await firstUser(db, now);
    expect(admin.isAdmin).toBe(true);

    const invite = await createInvite(db, admin.id, { now });
    const member = await joinWithInviteToken(db, invite.id, "Sam", { env: {}, now });
    expect(member.isAdmin).toBe(false);
    expect(await countUsers(db)).toBe(2);

    const rows = await db.select().from(users).all();
    expect(rows.filter((user) => user.isAdmin)).toHaveLength(1);
  });
  it("marks expected invite rejections as HTTP 400", async () => {
    const db = createTestDb();
    try {
      await joinWithInviteToken(db, "missing-token", "Sam", { env: {}, now: new Date() });
      throw new Error("expected join to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestError);
      expect(error).toMatchObject({ status: 400 });
    }
  });
});

describe("setup token bootstrap", () => {
  it("accepts SETUP_INVITE_TOKEN while no users exist and marks it used by creating the first user", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const env = { SETUP_INVITE_TOKEN: ENV_SETUP_TOKEN };

    const bootstrap = await ensureSetupInviteToken(db, { env, now });
    expect(bootstrap).toEqual({ token: ENV_SETUP_TOKEN, source: "env", created: false });
    expect(await db.select().from(inviteTokens).all()).toHaveLength(0);
    expect(await validateInviteToken(db, ENV_SETUP_TOKEN, now, env)).toEqual({
      valid: true,
      message: null,
      reservedName: null,
    });

    const admin = await joinWithInviteToken(db, ENV_SETUP_TOKEN, "Alex", { env, now });
    expect(admin.isAdmin).toBe(true);
    expect(admin.inviteTokenId).toBe(ENV_SETUP_TOKEN);

    const audit = await db.select().from(inviteTokens).where(eq(inviteTokens.id, ENV_SETUP_TOKEN)).get();
    expect(audit?.usedBy).toBe(admin.id);

    expect(await validateInviteToken(db, ENV_SETUP_TOKEN, now, env)).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
    await expect(joinWithInviteToken(db, ENV_SETUP_TOKEN, "Sam", { env, now })).rejects.toThrow(
      /not valid or is no longer available/,
    );
    expect(await ensureSetupInviteToken(db, { env, now })).toBeNull();
  });

  it("rejects a short operator-provided setup token", async () => {
    const db = createTestDb();
    await expect(
      ensureSetupInviteToken(db, {
        env: { SETUP_INVITE_TOKEN: "too-short" },
        now: new Date("2026-01-10T12:00:00Z"),
      }),
    ).rejects.toThrow(/at least 32/);
  });

  it("uses the same DB-first precedence for env-token validation and join", async () => {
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

    expect(await countUsers(db)).toBe(0);
    expect(await validateInviteToken(db, ENV_SETUP_TOKEN, now, env)).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
    await expect(joinWithInviteToken(db, ENV_SETUP_TOKEN, "Alex", { env, now })).rejects.toThrow(
      BadRequestError,
    );
  });

  it("invalidates an unused generated token when an env token is configured", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const generated = await ensureSetupInviteToken(db, { env: {}, now });
    expect(generated).not.toBeNull();

    const configured = await ensureSetupInviteToken(db, {
      env: { SETUP_INVITE_TOKEN: ENV_SETUP_TOKEN },
      now,
    });

    expect(configured?.token).toBe(ENV_SETUP_TOKEN);
    expect(await db.select().from(inviteTokens).all()).toHaveLength(0);
    expect(await validateInviteToken(db, generated!.token, now, {})).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
  });

  it("generates a 24h setup token when the env token is unset and no users exist", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");

    const first = await ensureSetupInviteToken(db, { env: {}, now });
    expect(first).not.toBeNull();
    expect(first?.source).toBe("generated");
    expect(first?.created).toBe(true);
    expect(first?.token).toHaveLength(SETUP_TOKEN_LENGTH);
    expect(SETUP_TOKEN_LENGTH).toBe(48);

    const row = await db.select().from(inviteTokens).where(eq(inviteTokens.id, first!.token)).get();
    expect(row?.createdBy).toBe("setup");
    expect(row?.usedBy).toBeNull();
    expect(row?.expiresAt.getTime()).toBe(now.getTime() + DAY_MS);

    const second = await ensureSetupInviteToken(db, { env: {}, now: new Date(now.getTime() + 1000) });
    expect(second).toEqual({ token: first!.token, source: "generated", created: false });

    expect(await validateInviteToken(db, first!.token, new Date(now.getTime() + 25 * 60 * 60 * 1000), {})).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });

    const admin = await joinWithInviteToken(db, first!.token, "Alex", { env: {}, now });
    expect(admin.isAdmin).toBe(true);
    expect(await ensureSetupInviteToken(db, { env: {}, now })).toBeNull();
  });

  it("replaces short or expired generated tokens and prunes extra active tokens", async () => {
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

    const replacement = await ensureSetupInviteToken(db, { env: {}, now });
    expect(replacement?.created).toBe(true);
    expect(replacement?.token).toHaveLength(SETUP_TOKEN_LENGTH);
    expect((await db.select().from(inviteTokens).all()).map((row) => row.id)).toEqual([replacement!.token]);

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
    const pruned = await ensureSetupInviteToken(db, { env: {}, now });
    expect(pruned?.created).toBe(false);
    expect(await db.select().from(inviteTokens).all()).toHaveLength(1);
    expect((await db.select().from(inviteTokens).all())[0]?.id).toBe(pruned!.token);
  });

  it("rejects and removes an unused setup row once users exist", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    await firstUser(db, now);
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

    expect(await validateInviteToken(db, staleToken, now, {})).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
    await expect(joinWithInviteToken(db, staleToken, "Mallory", { env: {}, now })).rejects.toThrow(
      BadRequestError,
    );
    expect(await ensureSetupInviteToken(db, { env: {}, now })).toBeNull();
    expect(await db.select().from(inviteTokens).where(eq(inviteTokens.id, staleToken)).get()).toBeUndefined();
  });

  it("removes other unused setup rows when the first user joins", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const generated = await ensureSetupInviteToken(db, { env: {}, now });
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

    const admin = await joinWithInviteToken(db, generated!.token, "Alex", { env: {}, now });

    expect(admin.isAdmin).toBe(true);
    expect(await db.select().from(inviteTokens).where(eq(inviteTokens.id, extraToken)).get()).toBeUndefined();
    expect(
      (await db.select().from(inviteTokens).where(eq(inviteTokens.id, generated!.token)).get())?.usedBy,
    ).toBe(admin.id);
  });

  it("returns null from ensureSetupInviteToken once users exist", async () => {
    const db = createTestDb();
    await firstUser(db);
    expect(await ensureSetupInviteToken(db, { env: {}, now: new Date() })).toBeNull();
  });
});

describe("invite administration", () => {
  it("creates, lists and clears expired invite tokens", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = await firstUser(db, now);

    const active = await createInvite(db, admin.id, { now });
    const expired = await createInvite(db, admin.id, { now, ttlDays: -1 });
    const used = await createInvite(db, admin.id, { now });
    await joinWithInviteToken(db, used.id, "Sam", { env: {}, now });
    const member = await db.select().from(users).where(eq(users.name, "Sam")).get();
    expect(member).toBeDefined();

    const list = await listInviteTokenDTOs(db, now);
    const byToken = new Map(list.map((item) => [item.token, item]));
    expect(byToken.get(active.id)?.status).toBe("active");
    expect(byToken.get(expired.id)?.status).toBe("expired");
    expect(byToken.get(used.id)?.status).toBe("used");
    expect(byToken.get(used.id)?.usedBy).toBe(member!.id);
    expect(byToken.get(used.id)?.usedByName).toBe("Sam");
    expect(byToken.get(active.id)?.expiresAt).toBe(new Date(now.getTime() + 7 * DAY_MS).toISOString());

    const removed = await clearExpiredInviteTokens(db, now);
    expect(removed).toBe(1);
    const remaining = (await listInviteTokenDTOs(db, now)).map((item) => item.token);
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
      const admin = await firstUser(db, now);
      const invite = await createInvite(db, admin.id, { now });
      const sam = await joinWithInviteToken(db, invite.id, "Sam", { env: {}, now });
      const oldToken = await createSessionToken(sam);
      const before = await countUsers(db);

      const reInvite = await createReInvite(db, admin.id, sam.id, { now });
      expect(reInvite.reservedFor).toBe(sam.id);
      expect(await validateInviteToken(db, reInvite.id, now, {})).toEqual({
        valid: true,
        message: null,
        reservedName: "Sam",
      });

      const again = await joinWithInviteToken(db, reInvite.id, "anything", { env: {}, now });
      expect(again.id).toBe(sam.id);
      expect(again.name).toBe("Sam");
      expect(again.isAdmin).toBe(false);
      expect(again.sessionVersion).toBe(sam.sessionVersion + 1);
      expect(await countUsers(db)).toBe(before);
      expect(await resolveSession(db, oldToken)).toBeNull();
      expect(await resolveSession(db, await createSessionToken(again))).toMatchObject({
        id: sam.id,
        sessionVersion: again.sessionVersion,
      });

      const row = await db.select().from(inviteTokens).where(eq(inviteTokens.id, reInvite.id)).get();
      expect(row?.usedBy).toBe(sam.id);
      await expect(joinWithInviteToken(db, reInvite.id, "Sam", { env: {}, now })).rejects.toThrow(
        /not valid or is no longer available/,
      );
    } finally {
      if (previousSecret === undefined) delete process.env.SESSION_SECRET;
      else process.env.SESSION_SECRET = previousSecret;
    }
  });

  it("rejects a re-invite for an unknown member", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = await firstUser(db, now);
    await expect(createReInvite(db, admin.id, "no-such-user", { now })).rejects.toThrow(
      /does not exist/,
    );
  });

  it("expires like a plain invite and lists the reserved member", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = await firstUser(db, now);
    const invite = await createInvite(db, admin.id, { now });
    const sam = await joinWithInviteToken(db, invite.id, "Sam", { env: {}, now });

    const reInvite = await createReInvite(db, admin.id, sam.id, { now });
    const later = new Date(now.getTime() + 8 * DAY_MS);
    expect(await validateInviteToken(db, reInvite.id, later, {})).toEqual({
      valid: false,
      message: INVALID_INVITE_MESSAGE,
      reservedName: null,
    });
    await expect(joinWithInviteToken(db, reInvite.id, "Sam", { env: {}, now: later })).rejects.toThrow(
      /not valid or is no longer available/,
    );

    const listed = (await listInviteTokenDTOs(db, later)).find((item) => item.token === reInvite.id);
    expect(listed?.reservedFor).toBe(sam.id);
    expect(listed?.reservedForName).toBe("Sam");
  });
});

describe("duplicate names on plain invites", () => {
  it("rejects joining with an existing member's name, case-insensitively", async () => {
    const db = createTestDb();
    const now = new Date("2026-01-10T12:00:00Z");
    const admin = await firstUser(db, now);
    const invite = await createInvite(db, admin.id, { now });
    const sam = await joinWithInviteToken(db, invite.id, "Sam", { env: {}, now });
    expect(await countUsers(db)).toBe(2);

    const invite2 = await createInvite(db, admin.id, { now });
    await expect(joinWithInviteToken(db, invite2.id, "sam", { env: {}, now })).rejects.toThrow(
      /already in the group/,
    );
    await expect(joinWithInviteToken(db, invite2.id, sam.name, { env: {}, now })).rejects.toThrow(
      /re-invite/,
    );
    expect(await countUsers(db)).toBe(2);

    const stillActive = await db.select().from(inviteTokens).where(eq(inviteTokens.id, invite2.id)).get();
    expect(stillActive?.usedBy).toBeNull();
  });
});
