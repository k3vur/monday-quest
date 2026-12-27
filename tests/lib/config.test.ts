import { afterEach, describe, expect, it } from "vitest";
import { cookieSecure, legacySessionGraceUntil, sessionSecret, trustProxy } from "../../src/lib/config";

const previous = process.env.SESSION_SECRET;
const previousGrace = process.env.LEGACY_SESSION_GRACE_UNTIL;
const previousProxy = process.env.TRUST_PROXY;
const previousCookieSecure = process.env.COOKIE_SECURE;

afterEach(() => {
  if (previous === undefined) delete process.env.SESSION_SECRET;
  else process.env.SESSION_SECRET = previous;
  if (previousGrace === undefined) delete process.env.LEGACY_SESSION_GRACE_UNTIL;
  else process.env.LEGACY_SESSION_GRACE_UNTIL = previousGrace;
  if (previousProxy === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = previousProxy;
  if (previousCookieSecure === undefined) delete process.env.COOKIE_SECURE;
  else process.env.COOKIE_SECURE = previousCookieSecure;
});

describe("legacySessionGraceUntil", () => {
  it("is disabled when unset and rejects invalid timestamps", () => {
    delete process.env.LEGACY_SESSION_GRACE_UNTIL;
    expect(legacySessionGraceUntil()).toBeNull();
    for (const value of [
      "not-a-date",
      "2026-01-10",
      "2026-01-10 12:00:00Z",
      "2026-02-29T12:00:00Z",
      "2026-01-10T12:00:00",
    ]) {
      process.env.LEGACY_SESSION_GRACE_UNTIL = value;
      expect(() => legacySessionGraceUntil()).toThrow(/valid ISO timestamp/);
    }
  });

  it("returns explicit ISO expiries as epoch milliseconds", () => {
    for (const value of ["2026-01-10T12:00:00.000Z", "2026-01-10T13:00:00+01:00"]) {
      process.env.LEGACY_SESSION_GRACE_UNTIL = value;
      expect(legacySessionGraceUntil()).toBe(Date.parse(value));
    }
  });
});

describe("cookieSecure", () => {
  it("defaults to true and accepts only explicit boolean values", () => {
    delete process.env.COOKIE_SECURE;
    expect(cookieSecure()).toBe(true);
    process.env.COOKIE_SECURE = "";
    expect(cookieSecure()).toBe(true);
    process.env.COOKIE_SECURE = "true";
    expect(cookieSecure()).toBe(true);
    process.env.COOKIE_SECURE = " FALSE ";
    expect(cookieSecure()).toBe(false);
    for (const value of ["1", "yes", "secure", " "]) {
      process.env.COOKIE_SECURE = value;
      expect(() => cookieSecure()).toThrow(/true.*false/);
    }
  });
});

describe("trustProxy", () => {
  it("defaults to false and accepts only explicit boolean values", () => {
    delete process.env.TRUST_PROXY;
    expect(trustProxy()).toBe(false);
    process.env.TRUST_PROXY = "";
    expect(trustProxy()).toBe(false);
    process.env.TRUST_PROXY = "true";
    expect(trustProxy()).toBe("loopback");
    process.env.TRUST_PROXY = " FALSE ";
    expect(trustProxy()).toBe(false);
    for (const value of ["1", "yes", "loopback", " "]) {
      process.env.TRUST_PROXY = value;
      expect(() => trustProxy()).toThrow(/true.*false/);
    }
  });
});

describe("sessionSecret", () => {
  it("rejects missing and short secrets", () => {
    delete process.env.SESSION_SECRET;
    expect(() => sessionSecret()).toThrow(/32 bytes/);
    process.env.SESSION_SECRET = "x".repeat(31);
    expect(() => sessionSecret()).toThrow(/32 bytes/);
  });

  it("measures UTF-8 bytes and accepts a 32-byte secret", () => {
    process.env.SESSION_SECRET = "é".repeat(15);
    expect(() => sessionSecret()).toThrow(/32 bytes/);
    process.env.SESSION_SECRET = "é".repeat(16);
    expect(sessionSecret()).toBe("é".repeat(16));
    process.env.SESSION_SECRET = "x".repeat(32);
    expect(sessionSecret()).toBe("x".repeat(32));
  });
});
