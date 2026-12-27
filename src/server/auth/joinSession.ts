import { BadRequestError } from "../errors.ts";
import { clearSessionCookie, setSessionCookie } from "./session.ts";
import type { SessionTokenUser } from "./session.ts";

export const JOIN_COOKIE_FAILURE_MESSAGE =
  "Sign-in was processed, but the session cookie could not be set. Ask an admin for a new re-invite link.";
export const JOIN_RECOVERY_FAILURE_MESSAGE =
  "Sign-in was processed, but the session cookie could not be set. Automatic recovery could not be created; ask the server operator for help.";

export interface JoinCookieOperations {
  set: (user: SessionTokenUser) => Promise<void>;
  clear: () => void;
}

export async function issueJoinSessionCookie(
  user: SessionTokenUser,
  operations: JoinCookieOperations = { set: setSessionCookie, clear: clearSessionCookie },
  recover?: () => string,
): Promise<void> {
  try {
    await operations.set(user);
  } catch {
    try {
      operations.clear();
    } catch {
      void 0;
    }
    let message = JOIN_COOKIE_FAILURE_MESSAGE;
    if (recover) {
      try {
        message = recover();
      } catch {
        message = JOIN_RECOVERY_FAILURE_MESSAGE;
        console.error("[games-backlog] Could not create join recovery invite.");
      }
    }
    console.error("[games-backlog] Session cookie issuance failed after join.");
    throw new BadRequestError(message);
  }
}
