import { getDb } from "../db/client.ts";
import type { DB } from "../db/client.ts";
import { ensureSetupInviteToken } from "./invites.ts";
import type { SetupBootstrapResult } from "./invites.ts";
import { clearInviteFile, inviteFilePath, writeInviteFile } from "./inviteFile.ts";

export const SETUP_INVITE_FILENAME = "setup-invite.txt";

export function setupInviteFilePath(): string {
  return inviteFilePath(SETUP_INVITE_FILENAME);
}

export function writeSetupInviteFile(token: string): string {
  return writeInviteFile(SETUP_INVITE_FILENAME, token);
}

export function clearSetupInviteFile(): void {
  clearInviteFile(SETUP_INVITE_FILENAME);
}

export async function runSetupBootstrap(db: DB = getDb()): Promise<SetupBootstrapResult | null> {
  const result = await ensureSetupInviteToken(db);
  if (!result) {
    clearSetupInviteFile();
    return null;
  }
  if (result.source === "generated") {
    writeSetupInviteFile(result.token);
    console.log(
      `[mondayquest] First-time setup invite written to ${SETUP_INVITE_FILENAME} under DATA_DIR.`,
    );
  } else {
    clearSetupInviteFile();
    console.log("[mondayquest] First-time setup token from SETUP_INVITE_TOKEN is ready to use.");
  }
  return result;
}
