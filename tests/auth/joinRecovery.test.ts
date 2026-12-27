import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { users } from "../../src/server/db/schema";
import {
  adminRecoveryInviteFilePath,
  clearAdminRecoveryInviteFile,
  createAdminJoinRecovery,
  joinRecoveryFor,
} from "../../src/server/auth/joinRecovery";
import {
  countUsers,
  joinWithInviteToken,
  validateInviteToken,
} from "../../src/server/auth/invites";
import { createTestDb } from "../helpers/db";

let tempDir: string;
let previousDataDir: string | undefined;
let previousPublicUrl: string | undefined;

beforeEach(() => {
  previousDataDir = process.env.DATA_DIR;
  previousPublicUrl = process.env.PUBLIC_URL;
  tempDir = mkdtempSync(join(tmpdir(), "gb-join-recovery-"));
  process.env.DATA_DIR = tempDir;
  process.env.PUBLIC_URL = "https://games.example.test/";
});

afterEach(() => {
  if (previousDataDir === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = previousDataDir;
  if (previousPublicUrl === undefined) delete process.env.PUBLIC_URL;
  else process.env.PUBLIC_URL = previousPublicUrl;
  rmSync(tempDir, { recursive: true, force: true });
});

async function dbWithAdmin() {
  const db = createTestDb();
  db.insert(users)
    .values({ id: "admin-1", name: "Admin", isAdmin: true, createdAt: new Date() })
    .run();
  const admin = await db.select().from(users).get();
  if (!admin) throw new Error("missing test admin");
  return { db, admin };
}

describe("admin join recovery", () => {
  it("writes a protected, single-use reserved link for the same admin", async () => {
    const { db, admin } = await dbWithAdmin();
    const message = await createAdminJoinRecovery(db, admin);
    const path = adminRecoveryInviteFilePath();
    const url = readFileSync(path, "utf8").trim();
    const token = url.split("/").pop() ?? "";

    expect(message.endsWith(url)).toBe(true);
    expect(url).toMatch(/^https:\/\/games\.example\.test\/join\//);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(await validateInviteToken(db, token)).toMatchObject({ valid: true, reservedName: "Admin" });

    const joined = await joinWithInviteToken(db, token, "Ignored for reserved join");
    expect(joined.id).toBe(admin.id);
    expect(joined.sessionVersion).toBe(admin.sessionVersion + 1);
    expect(await countUsers(db)).toBe(1);
    expect((await validateInviteToken(db, token)).valid).toBe(false);

    clearAdminRecoveryInviteFile();
    expect(existsSync(path)).toBe(false);
  });

  it("offers automatic recovery only to admins", async () => {
    const { db, admin } = await dbWithAdmin();
    expect(joinRecoveryFor(db, admin)).toBeTypeOf("function");
    db.update(users).set({ isAdmin: false }).run();
    const member = await db.select().from(users).get();
    if (!member) throw new Error("missing test member");
    expect(joinRecoveryFor(db, member)).toBeUndefined();
    expect(existsSync(adminRecoveryInviteFilePath())).toBe(false);
  });

  it("returns the new link without logging it if the recovery file cannot be written", async () => {
    const { db, admin } = await dbWithAdmin();
    const blocked = join(tempDir, "not-a-directory");
    writeFileSync(blocked, "file");
    process.env.DATA_DIR = blocked;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const message = await createAdminJoinRecovery(db, admin);
      const url = message.slice(message.lastIndexOf(" ") + 1);
      const token = url.split("/").pop() ?? "";
      expect(url).toMatch(/^https:\/\/games\.example\.test\/join\//);
      expect(await validateInviteToken(db, token)).toMatchObject({ valid: true, reservedName: "Admin" });
      expect(log).toHaveBeenCalledWith("[mondayquest] Could not write admin recovery invite file.");
      expect(log.mock.calls.flat().join(" ")).not.toContain(token);
    } finally {
      log.mockRestore();
    }
  });
});
