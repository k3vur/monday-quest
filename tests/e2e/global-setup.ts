import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const STATE_FILE = join(tmpdir(), "games-backlog-e2e-state.json");
const SETUP_LINK_PATTERN = /\[games-backlog\] First-time setup invite link: (\S+\/join\/(\S+))/;

interface E2eState {
  baseUrl: string;
  setupToken: string;
  setupUrl: string;
  dataDir: string;
  pid: number;
}

async function portIsFree(): Promise<boolean> {
  const probe = await fetch(`${BASE_URL}/join`, { signal: AbortSignal.timeout(500) }).catch(
    () => null,
  );
  return probe === null;
}

export async function globalSetup(): Promise<void> {
  if (!(await portIsFree())) {
    throw new Error(
      `port ${PORT} is already in use; stop the other server before running e2e tests`,
    );
  }

  const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
  const dataDir = mkdtempSync(join(tmpdir(), "gb-e2e-data-"));
  const child = spawn(process.execPath, [join(repoRoot, ".output/server/index.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      SESSION_SECRET: randomBytes(32).toString("hex"),
      PORT: String(PORT),
      COOKIE_SECURE: "false",
      SETUP_INVITE_TOKEN: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let output = "";
  const collect = (chunk: Buffer): void => {
    output += chunk.toString();
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);

  const fail = (message: string): never => {
    child.kill("SIGKILL");
    rmSync(dataDir, { recursive: true, force: true });
    throw new Error(message);
  };

  const startedAt = Date.now();
  let setupToken: string | null = null;
  while (setupToken === null) {
    if (child.exitCode !== null) {
      fail(`e2e server exited early (code ${child.exitCode}):\n${output}`);
    }
    const match = SETUP_LINK_PATTERN.exec(output);
    if (match) {
      setupToken = match[2];
      const state: E2eState = {
        baseUrl: BASE_URL,
        setupToken,
        setupUrl: match[1],
        dataDir,
        pid: child.pid ?? 0,
      };
      writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
    } else {
      if (Date.now() - startedAt > 60_000) {
        fail(`e2e server did not log a setup invite link:\n${output}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  for (;;) {
    try {
      const response = await fetch(`${BASE_URL}/join`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (child.exitCode !== null || Date.now() - startedAt > 90_000) {
      fail(`e2e server never became reachable:\n${output}`);
    }
  }
}

export default globalSetup;
