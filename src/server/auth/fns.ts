import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getDb } from "../db/client.ts";
import {
  enforcePublicRateLimit,
  enforceUserRateLimit,
  inviteCreateRateLimiter,
  inviteLookupRateLimiter,
  joinRateLimiter,
} from "../rateLimit.ts";
import {
  clearExpiredInviteTokens,
  createInvite,
  createReInvite,
  hasUsers,
  hasSetupEnvToken,
  joinWithInviteToken,
  listInviteTokenDTOs,
  validateInviteToken as validateInviteTokenService,
} from "./invites.ts";
import { clearSetupInviteFile, ensureSetupReady } from "./setup.ts";
import { issueJoinSessionCookie } from "./joinSession.ts";
import { clearAdminRecoveryInviteFile, joinRecoveryFor } from "./joinRecovery.ts";
import {
  clearSessionCookie,
  ForbiddenError,
  requireSession,
  setSessionCookie,
} from "./session.ts";
import {
  emptyInputSchema,
  joinInputSchema,
  reInviteInputSchema,
  schemaValidator,
  tokenInputSchema,
  updateNameInputSchema,
} from "./schemas.ts";
import {
  computeUnspentPoints,
  incrementSessionVersion,
  listUserSummaries,
  updateUserName,
} from "./users.ts";

export const withSession = createMiddleware({ type: "function" }).server(async ({ next }) => {
  const user = await requireSession();
  return next({ context: { user } });
});

export const withAdmin = createMiddleware({ type: "function" })
  .middleware([withSession])
  .server(async ({ next, context }) => {
    if (!context.user.isAdmin) throw new ForbiddenError();
    return next();
  });

export const joinWithInvite = createServerFn({ method: "POST" })
  .validator(schemaValidator(joinInputSchema))
  .handler(async ({ data }) => {
    await enforcePublicRateLimit(joinRateLimiter, "join");
    const db = getDb();
    // Lazy Workers bootstrap (no-op once per process; see setup.ts). On the
    // sqlite driver the Nitro plugin already ran it at boot.
    await ensureSetupReady(db);
    const user = await joinWithInviteToken(db, data.token, data.name);
    clearSetupInviteFile();
    await issueJoinSessionCookie(user, undefined, joinRecoveryFor(db, user));
    if (user.isAdmin) clearAdminRecoveryInviteFile();
    return { ok: true as const, redirect: "/" };
  });

export const logout = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(emptyInputSchema))
  .handler(async ({ context }) => {
    await incrementSessionVersion(getDb(), context.user.id);
    clearSessionCookie();
    return { ok: true as const, redirect: "/join" };
  });

export const getMe = createServerFn({ method: "GET" })
  .middleware([withSession])
  .validator(schemaValidator(emptyInputSchema))
  .handler(async ({ context }) => {
    const db = getDb();
    return {
      id: context.user.id,
      name: context.user.name,
      isAdmin: context.user.isAdmin,
      unspentPoints: await computeUnspentPoints(db, context.user.id),
    };
  });

export const updateMyName = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(updateNameInputSchema))
  .handler(async ({ context, data }) => {
    const updated = await updateUserName(getDb(), context.user.id, data.name);
    await setSessionCookie(updated);
    return {};
  });

export const createInviteToken = createServerFn({ method: "POST" })
  .middleware([withAdmin])
  .validator(schemaValidator(emptyInputSchema))
  .handler(async ({ context }) => {
    enforceUserRateLimit(inviteCreateRateLimiter, "invite-create", context.user.id);
    const row = await createInvite(getDb(), context.user.id);
    return { token: row.id };
  });

export const createReInviteToken = createServerFn({ method: "POST" })
  .middleware([withAdmin])
  .validator(schemaValidator(reInviteInputSchema))
  .handler(async ({ context, data }) => {
    enforceUserRateLimit(inviteCreateRateLimiter, "invite-create", context.user.id);
    const row = await createReInvite(getDb(), context.user.id, data.userId);
    return { token: row.id };
  });

export const listMembers = createServerFn({ method: "GET" })
  .middleware([withAdmin])
  .validator(schemaValidator(emptyInputSchema))
  .handler(async () => await listUserSummaries(getDb()));

export const listInviteTokens = createServerFn({ method: "GET" })
  .middleware([withAdmin])
  .validator(schemaValidator(emptyInputSchema))
  .handler(async () => await listInviteTokenDTOs(getDb()));

export const clearExpiredTokens = createServerFn({ method: "POST" })
  .middleware([withAdmin])
  .validator(schemaValidator(emptyInputSchema))
  .handler(async () => {
    await clearExpiredInviteTokens(getDb());
    return {};
  });

export const validateInviteToken = createServerFn({ method: "GET" })
  .validator(schemaValidator(tokenInputSchema))
  .handler(async ({ data }) => {
    await enforcePublicRateLimit(inviteLookupRateLimiter, "invite-lookup");
    const db = getDb();
    // Same lazy Workers bootstrap as the join endpoint; on sqlite this is a
    // cached no-op after the boot plugin (public invite GETs still never
    // re-run the disk-based setup bootstrap there).
    await ensureSetupReady(db);
    return await validateInviteTokenService(db, data.token);
  });

export const getJoinStatus = createServerFn({ method: "GET" })
  .validator(schemaValidator(emptyInputSchema))
  .handler(async () => {
    await enforcePublicRateLimit(inviteLookupRateLimiter, "invite-lookup");
    const db = getDb();
    await ensureSetupReady(db);
    return {
      hasUsers: await hasUsers(db),
      envSetupToken: hasSetupEnvToken(),
    };
  });
