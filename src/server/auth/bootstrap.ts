import { definePlugin } from "nitro";
import { sessionSecret } from "../../lib/config.ts";
import { runSetupBootstrap } from "./setup.ts";

export default definePlugin(() => {
  try {
    sessionSecret();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[games-backlog] Refusing to start: ${message}`);
    process.exit(1);
  }
  runSetupBootstrap();
});
