import { SignJWT, jwtVerify } from "jose";
import { deleteCookie, getCookie, setCookie } from "@tanstack/react-start/server";
import {
  cookieSecure,
  legacySessionGraceUntil,
  SESSION_TTL_DAYS,
  sessionSecret,
} from "../../lib/config.ts";
import { getDb } from "../db/client.ts";
import type { DB } from "../db/client.ts";
import { getUserById } from "./users.ts";

export const SESSION_COOKIE_NAME = "gb_session";

const SESSION_TTL_SECONDS = SESSION_TTL_DAYS * 24 * 60 * 60;

export interface SessionTokenUser {
  id: string;
  name: string;
  sessionVersion: number;
}

export interface SessionUser extends SessionTokenUser {
  isAdmin: boolean;
}

export interface SessionPayload {
  sub: string;
  name: string;
  sessionVersion: number | null;
}

export class UnauthorizedError extends Error {
  readonly status = 401;

  constructor(message = "You need to sign in to continue.") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends Error {
  readonly status = 403;

  constructor(message = "You do not have permission to do that.") {
    super(message);
    this.name = "ForbiddenError";
  }
}

function sessionKey(): Uint8Array {
  return new TextEncoder().encode(sessionSecret());
}

export async function createSessionToken(
  user: SessionTokenUser,
  now: Date = new Date(),
): Promise<string> {
  const issuedAt = Math.floor(now.getTime() / 1000);
  return new SignJWT({ name: user.name, sv: user.sessionVersion })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt(issuedAt)
    .setExpirationTime(issuedAt + SESSION_TTL_SECONDS)
    .sign(sessionKey());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  const key = sessionKey();
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
    if (typeof payload.sub !== "string" || typeof payload.name !== "string") return null;
    if (payload.sv === undefined) {
      return { sub: payload.sub, name: payload.name, sessionVersion: null };
    }
    if (typeof payload.sv !== "number" || !Number.isInteger(payload.sv) || payload.sv < 0) {
      return null;
    }
    return { sub: payload.sub, name: payload.name, sessionVersion: payload.sv };
  } catch {
    return null;
  }
}

export async function resolveSession(db: DB, token: string | null | undefined): Promise<SessionUser | null> {
  if (!token) return null;
  const payload = await verifySessionToken(token);
  if (!payload) return null;
  const row = await getUserById(db, payload.sub);
  if (!row) return null;
  if (payload.sessionVersion === null) {
    const graceUntil = legacySessionGraceUntil();
    if (row.sessionVersion !== 0 || graceUntil === null || Date.now() >= graceUntil) {
      return null;
    }
  } else if (row.sessionVersion !== payload.sessionVersion) {
    return null;
  }
  return {
    id: row.id,
    name: row.name,
    isAdmin: row.isAdmin,
    sessionVersion: row.sessionVersion,
  };
}

export function requireSessionUser(user: SessionUser | null): SessionUser {
  if (!user) throw new UnauthorizedError();
  return user;
}

export function requireAdminUser(user: SessionUser | null): SessionUser {
  const signedIn = requireSessionUser(user);
  if (!signedIn.isAdmin) throw new ForbiddenError();
  return signedIn;
}

export async function setSessionCookie(user: SessionTokenUser): Promise<void> {
  const token = await createSessionToken(user);
  setCookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: cookieSecure(),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(): void {
  deleteCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: cookieSecure(),
    sameSite: "lax",
    path: "/",
  });
}

function readSessionCookie(): string | undefined {
  try {
    return getCookie(SESSION_COOKIE_NAME);
  } catch {
    return undefined;
  }
}

export async function getSession(): Promise<SessionUser | null> {
  const token = readSessionCookie();
  if (!token) return null;
  return resolveSession(getDb(), token);
}

export async function requireSession(): Promise<SessionUser> {
  return requireSessionUser(await getSession());
}

export async function requireAdmin(): Promise<SessionUser> {
  return requireAdminUser(await getSession());
}
