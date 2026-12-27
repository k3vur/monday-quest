import { definePlugin } from "nitro";
import {
  cookieSecure,
  legacySessionGraceUntil,
  sessionSecret,
  trustProxy,
} from "../../lib/config.ts";
import { setupTokenFromEnv } from "./invites.ts";
import { runSetupBootstrap } from "./setup.ts";

export function validateAuthBootstrapConfig(): void {
  sessionSecret();
  setupTokenFromEnv();
  legacySessionGraceUntil();
  trustProxy();
  cookieSecure();
}

export default definePlugin(() => {
  try {
    validateAuthBootstrapConfig();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[games-backlog] Refusing to start: ${message}`);
    process.exit(1);
  }
  runSetupBootstrap();
});
