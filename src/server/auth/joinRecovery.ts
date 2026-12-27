import type { DB } from "../db/client.ts";
import { dbDriver } from "../db/platform.ts";
import { clearInviteFile, inviteFilePath, inviteUrl, writeInviteFile } from "./inviteFile.ts";
import { createReInvite } from "./invites.ts";
import type { UserRow } from "./users.ts";

export const ADMIN_RECOVERY_INVITE_FILENAME = "admin-recovery-invite.txt";

export function adminRecoveryInviteFilePath(): string {
  return inviteFilePath(ADMIN_RECOVERY_INVITE_FILENAME);
}

// The recovery file is a sqlite affordance; on d1 there is no writable disk,
// so writes/clears no-op there (the link is already returned to the join
// client in the failure message).
export function clearAdminRecoveryInviteFile(): void {
  if (dbDriver() === "d1") return;
  clearInviteFile(ADMIN_RECOVERY_INVITE_FILENAME);
}

export const ADMIN_JOIN_COOKIE_FAILURE_MESSAGE =
  "Sign-in was processed, but the session cookie could not be set. Use this new single-use admin recovery link; the consumed link cannot be retried:";

export async function createAdminJoinRecovery(db: DB, user: UserRow): Promise<string> {
  const recovery = await createReInvite(db, user.id, user.id);
  const url = inviteUrl(recovery.id);
  if (dbDriver() === "sqlite") {
    try {
      writeInviteFile(ADMIN_RECOVERY_INVITE_FILENAME, recovery.id);
    } catch {
      // The same new link is returned to the join client as a fallback.
      console.error("[mondayquest] Could not write admin recovery invite file.");
    }
  }
  return `${ADMIN_JOIN_COOKIE_FAILURE_MESSAGE} ${url}`;
}

export function joinRecoveryFor(db: DB, user: UserRow): (() => Promise<string>) | undefined {
  return user.isAdmin ? () => createAdminJoinRecovery(db, user) : undefined;
}
