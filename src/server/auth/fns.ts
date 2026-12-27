import { createMiddleware, createServerFn } from "@tanstack/react-start";
import { getDb } from "../db/client.ts";
import {
  clearExpiredInviteTokens,
  createInvite,
  hasUsers,
  hasSetupEnvToken,
  joinWithInviteToken,
  listInviteTokenDTOs,
  validateInviteToken as validateInviteTokenService,
} from "./invites.ts";
import { runSetupBootstrap } from "./setup.ts";
import {
  clearSessionCookie,
  ForbiddenError,
  requireSession,
  setSessionCookie,
} from "./session.ts";
import {
  emptyInputSchema,
  joinInputSchema,
  schemaValidator,
  tokenInputSchema,
  updateNameInputSchema,
} from "./schemas.ts";
import { computeUnspentPoints, updateUserName } from "./users.ts";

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
    const user = joinWithInviteToken(getDb(), data.token, data.name);
    await setSessionCookie({ id: user.id, name: user.name });
    return { ok: true as const, redirect: "/" };
  });

export const logout = createServerFn({ method: "POST" })
  .validator(schemaValidator(emptyInputSchema))
  .handler(() => {
    clearSessionCookie();
    return { ok: true as const, redirect: "/join" };
  });

export const getMe = createServerFn({ method: "GET" })
  .middleware([withSession])
  .validator(schemaValidator(emptyInputSchema))
  .handler(({ context }) => {
    const db = getDb();
    return {
      id: context.user.id,
      name: context.user.name,
      isAdmin: context.user.isAdmin,
      unspentPoints: computeUnspentPoints(db, context.user.id),
    };
  });

export const updateMyName = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(updateNameInputSchema))
  .handler(async ({ context, data }) => {
    const updated = updateUserName(getDb(), context.user.id, data.name);
    await setSessionCookie({ id: updated.id, name: updated.name });
    return {};
  });

export const createInviteToken = createServerFn({ method: "POST" })
  .middleware([withAdmin])
  .validator(schemaValidator(emptyInputSchema))
  .handler(({ context }) => {
    const row = createInvite(getDb(), context.user.id);
    return { token: row.id };
  });

export const listInviteTokens = createServerFn({ method: "GET" })
  .middleware([withAdmin])
  .validator(schemaValidator(emptyInputSchema))
  .handler(() => listInviteTokenDTOs(getDb()));

export const clearExpiredTokens = createServerFn({ method: "POST" })
  .middleware([withAdmin])
  .validator(schemaValidator(emptyInputSchema))
  .handler(() => {
    clearExpiredInviteTokens(getDb());
    return {};
  });

export const validateInviteToken = createServerFn({ method: "GET" })
  .validator(schemaValidator(tokenInputSchema))
  .handler(({ data }) => {
    runSetupBootstrap();
    return validateInviteTokenService(getDb(), data.token);
  });

export const getJoinStatus = createServerFn({ method: "GET" })
  .validator(schemaValidator(emptyInputSchema))
  .handler(() => {
    runSetupBootstrap();
    const db = getDb();
    return {
      hasUsers: hasUsers(db),
      envSetupToken: hasSetupEnvToken(),
    };
  });
