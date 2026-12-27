import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fchmodSync,
  fsyncSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { dataDir } from "../../lib/config.ts";

export function inviteFilePath(filename: string): string {
  if (!/^[a-z0-9-]+\.txt$/.test(filename)) throw new Error("Invalid invite filename.");
  return resolve(dataDir(), filename);
}

function inviteBaseUrl(): string {
  const port = process.env.PORT ?? "3000";
  return (process.env.PUBLIC_URL ?? `http://localhost:${port}`).replace(/\/$/, "");
}

export function inviteUrl(token: string): string {
  return `${inviteBaseUrl()}/join/${token}`;
}

export function writeInviteFile(filename: string, token: string): string {
  const url = inviteUrl(token);
  const path = inviteFilePath(filename);
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  let descriptor: number | null = null;
  try {
    descriptor = openSync(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    fchmodSync(descriptor, 0o600);
    writeFileSync(descriptor, `${url}\n`, { encoding: "utf8" });
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = null;
    renameSync(temporary, path);
    return url;
  } finally {
    if (descriptor !== null) {
      try {
        closeSync(descriptor);
      } catch {
        void 0;
      }
    }
    try {
      rmSync(temporary, { force: true });
    } catch {
      void 0;
    }
  }
}

export function clearInviteFile(filename: string): void {
  try {
    rmSync(inviteFilePath(filename), { force: true });
  } catch {
    console.warn(`[games-backlog] Could not remove ${filename}.`);
  }
}
