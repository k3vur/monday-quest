import { definePlugin } from "nitro";
import {
  cookieSecure,
  legacySessionGraceUntil,
  sessionSecret,
  trustProxy,
} from "../../lib/config.ts";
import { dbDriver } from "../db/platform.ts";
import { getDb } from "../db/client.ts";
import { setupTokenFromEnv } from "./invites.ts";
import { ensureSetupReady } from "./setup.ts";

export function validateAuthBootstrapConfig(): void {
  sessionSecret();
  setupTokenFromEnv();
  legacySessionGraceUntil();
  trustProxy();
  cookieSecure();
}

export default definePlugin(async () => {
  try {
    validateAuthBootstrapConfig();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[mondayquest] Refusing to start: ${message}`);
    process.exit(1);
  }
  // On the sqlite driver the setup bootstrap still runs at boot; on d1 there
  // is no writable persistent disk and no clean boot moment, so the plugin
  // no-ops and setup initialization happens lazily per isolate from the
  // public join/invite-lookup paths (see ensureSetupReady in setup.ts). The
  // driver check only reads DB_DRIVER from the environment — globalThis.__env__
  // (the Workers bindings) is never touched at module scope or here.
  if (dbDriver() === "sqlite") {
    await ensureSetupReady(getDb());
  }
});
