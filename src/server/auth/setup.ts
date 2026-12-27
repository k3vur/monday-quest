import { getDb } from "../db/client.ts";
import { ensureSetupInviteToken } from "./invites.ts";
import type { SetupBootstrapResult } from "./invites.ts";

const logState = globalThis as typeof globalThis & {
  __gamesBacklogLastLoggedToken?: string | null;
};

function logOnce(token: string, line: string): void {
  if (logState.__gamesBacklogLastLoggedToken === token) return;
  logState.__gamesBacklogLastLoggedToken = token;
  console.log(line);
}

export function logSetupInviteLink(token: string): void {
  const port = process.env.PORT ?? "3000";
  const base = process.env.PUBLIC_URL ?? `http://localhost:${port}`;
  console.log(`[games-backlog] First-time setup invite link: ${base}/join/${token}`);
}

export function runSetupBootstrap(): SetupBootstrapResult | null {
  try {
    const result = ensureSetupInviteToken(getDb());
    if (!result) return null;
    if (result.source === "generated") {
      const port = process.env.PORT ?? "3000";
      const base = process.env.PUBLIC_URL ?? `http://localhost:${port}`;
      logOnce(result.token, `[games-backlog] First-time setup invite link: ${base}/join/${result.token}`);
    } else {
      logOnce(`env:${result.token}`, "[games-backlog] First-time setup token from SETUP_INVITE_TOKEN is ready to use.");
    }
    return result;
  } catch (error) {
    console.warn(
      "[games-backlog] Skipped setup invite token bootstrap:",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}
