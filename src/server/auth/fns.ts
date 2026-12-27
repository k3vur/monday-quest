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
import { clearSetupInviteFile } from "./setup.ts";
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
    enforcePublicRateLimit(joinRateLimiter, "join");
    const db = getDb();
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
    enforcePublicRateLimit(inviteLookupRateLimiter, "invite-lookup");
    return await validateInviteTokenService(getDb(), data.token);
  });

export const getJoinStatus = createServerFn({ method: "GET" })
  .validator(schemaValidator(emptyInputSchema))
  .handler(async () => {
    enforcePublicRateLimit(inviteLookupRateLimiter, "invite-lookup");
    const db = getDb();
    return {
      hasUsers: await hasUsers(db),
      envSetupToken: hasSetupEnvToken(),
    };
  });
