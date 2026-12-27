import { dbDriver } from "../db/platform.ts";
import { getDb } from "../db/client.ts";
import type { DB } from "../db/client.ts";
import {
  deleteUnusedSetupTokens,
  ensureSetupInviteToken,
  hasUsers,
  setupTokenFromEnv,
} from "./invites.ts";
import type { SetupBootstrapResult } from "./invites.ts";
import { clearInviteFile, inviteFilePath, inviteUrl, writeInviteFile } from "./inviteFile.ts";

export const SETUP_INVITE_FILENAME = "setup-invite.txt";

export function setupInviteFilePath(): string {
  return inviteFilePath(SETUP_INVITE_FILENAME);
}

// File operations under DATA_DIR are sqlite-only: there is no writable
// persistent disk on d1, so writes/clears no-op there (the setup link is
// carried by SETUP_INVITE_TOKEN on d1 and cleanup is a no-op).
export function writeSetupInviteFile(token: string): string {
  if (dbDriver() === "d1") return inviteUrl(token);
  return writeInviteFile(SETUP_INVITE_FILENAME, token);
}

export function clearSetupInviteFile(): void {
  if (dbDriver() === "d1") return;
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

// On the d1 driver there is no writable persistent disk and no clean boot
// moment: generated setup links cannot be published as protected files, so
// SETUP_INVITE_TOKEN is the only bootstrap path there. The same validation and
// stale-token cleanup still run, but the generated-token branch is skipped
// entirely (generating an unpublishable link would only burn the setup state).
async function initializeSetupOnD1(db: DB): Promise<void> {
  const envToken = setupTokenFromEnv();
  const usersExist = await hasUsers(db);
  if (!envToken || usersExist) {
    await deleteUnusedSetupTokens(db);
    return;
  }
  await deleteUnusedSetupTokens(db);
  console.log("[mondayquest] First-time setup token from SETUP_INVITE_TOKEN is ready to use.");
}

let setupReadyPromise: Promise<void> | null = null;

// Lazily run the setup bootstrap at most once per process (per isolate on
// Workers). The Nitro plugin calls this at boot on the sqlite driver, so the
// lazy calls from the join/invite-lookup paths become a cached no-op there; on
// d1 the first public join/lookup request initializes instead. Failures are
// never swallowed: every caller awaits the same rejected promise, and a failed
// attempt clears the guard so a later request can retry.
export function ensureSetupReady(db: DB): Promise<void> {
  if (!setupReadyPromise) {
    setupReadyPromise = (async () => {
      if (dbDriver() === "d1") {
        await initializeSetupOnD1(db);
      } else {
        await runSetupBootstrap(db);
      }
    })().catch((error: unknown) => {
      setupReadyPromise = null;
      throw error;
    });
  }
  return setupReadyPromise;
}
