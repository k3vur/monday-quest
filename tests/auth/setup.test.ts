import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clearSetupInviteFile,
  runSetupBootstrap,
  setupInviteFilePath,
  writeSetupInviteFile,
} from "../../src/server/auth/setup";
import { createTestDb } from "../helpers/db";
import { validateAuthBootstrapConfig } from "../../src/server/auth/bootstrap";

let tempDir: string;
let previousDataDir: string | undefined;
let previousPublicUrl: string | undefined;
let previousSetupToken: string | undefined;

beforeEach(() => {
  previousDataDir = process.env.DATA_DIR;
  previousPublicUrl = process.env.PUBLIC_URL;
  previousSetupToken = process.env.SETUP_INVITE_TOKEN;
  delete process.env.SETUP_INVITE_TOKEN;
  tempDir = mkdtempSync(join(tmpdir(), "gb-setup-file-"));
  process.env.DATA_DIR = tempDir;
  process.env.PUBLIC_URL = "https://games.example.test/";
});

afterEach(() => {
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
  if (previousPublicUrl === undefined) delete process.env.PUBLIC_URL;
  else process.env.PUBLIC_URL = previousPublicUrl;
  if (previousSetupToken === undefined) delete process.env.SETUP_INVITE_TOKEN;
  else process.env.SETUP_INVITE_TOKEN = previousSetupToken;
  rmSync(tempDir, { recursive: true, force: true });
});

describe("setup invite file", () => {
  it("writes the link with mode 0600 and normalizes the public URL", () => {
    const url = writeSetupInviteFile("token-123");
    const path = setupInviteFilePath();

    expect(url).toBe("https://games.example.test/join/token-123");
    expect(readFileSync(path, "utf8")).toBe(`${url}\n`);
    expect(statSync(path).mode & 0o777).toBe(0o600);
  });

  it("restricts permissions when replacing an existing file", () => {
    writeSetupInviteFile("token-123");
    chmodSync(setupInviteFilePath(), 0o644);

    writeSetupInviteFile("token-456");

    expect(statSync(setupInviteFilePath()).mode & 0o777).toBe(0o600);
    expect(readFileSync(setupInviteFilePath(), "utf8")).toContain("token-456");
    expect(readdirSync(tempDir)).toEqual(["setup-invite.txt"]);
  });

  it("replaces a destination symlink without modifying its target", () => {
    const outside = join(tempDir, "outside.txt");
    writeSetupInviteFile("token-123");
    rmSync(setupInviteFilePath());
    writeFileSync(outside, "unchanged\n", { mode: 0o600 });
    symlinkSync(outside, setupInviteFilePath());

    writeSetupInviteFile("token-456");

    expect(readFileSync(outside, "utf8")).toBe("unchanged\n");
    expect(lstatSync(setupInviteFilePath()).isSymbolicLink()).toBe(false);
    expect(readFileSync(setupInviteFilePath(), "utf8")).toContain("token-456");
  });

  it("removes a stale generated file when an env setup token is configured", async () => {
    const db = createTestDb();
    const generated = await runSetupBootstrap(db);
    expect(generated?.source).toBe("generated");
    expect(existsSync(setupInviteFilePath())).toBe(true);

    process.env.SETUP_INVITE_TOKEN = "env-setup-token-0123456789abcdef";
    const configured = await runSetupBootstrap(db);

    expect(configured?.source).toBe("env");
    expect(existsSync(setupInviteFilePath())).toBe(false);
  });

  it("removes the file after setup and tolerates an already missing file", () => {
    writeSetupInviteFile("token-123");
    clearSetupInviteFile();
    expect(existsSync(setupInviteFilePath())).toBe(false);
    expect(() => clearSetupInviteFile()).not.toThrow();
  });

  it("rejects invalid cookie configuration during boot validation", () => {
    const keys = ["SESSION_SECRET", "COOKIE_SECURE", "LEGACY_SESSION_GRACE_UNTIL", "TRUST_PROXY"] as const;
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    try {
      process.env.SESSION_SECRET = "x".repeat(32);
      process.env.COOKIE_SECURE = "yes";
      delete process.env.LEGACY_SESSION_GRACE_UNTIL;
      process.env.TRUST_PROXY = "false";
      expect(() => validateAuthBootstrapConfig()).toThrow(/COOKIE_SECURE.*true.*false/);
      process.env.COOKIE_SECURE = "true";
      expect(() => validateAuthBootstrapConfig()).not.toThrow();
    } finally {
      for (const key of keys) {
        const value = previous[key];
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
