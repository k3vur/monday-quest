import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 4173;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const STATE_FILE = join(tmpdir(), "games-backlog-e2e-state.json");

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
  rmSync(STATE_FILE, { force: true });
  if (!(await portIsFree())) {
    throw new Error(`port ${PORT} is already in use; stop the other server before running e2e tests`);
  }

  const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
  const dataDir = mkdtempSync(join(tmpdir(), "gb-e2e-data-"));
  const setupFile = join(dataDir, "setup-invite.txt");
  const child = spawn(process.execPath, [join(repoRoot, ".output/server/index.mjs")], {
    cwd: repoRoot,
    env: {
      ...process.env,
      DATA_DIR: dataDir,
      SESSION_SECRET: randomBytes(32).toString("hex"),
      PORT: String(PORT),
      COOKIE_SECURE: "false",
      SETUP_INVITE_TOKEN: "",
      LEGACY_SESSION_GRACE_UNTIL: "",
      RAWG_API_KEY: "",
      PUBLIC_URL: BASE_URL,
      TRUST_PROXY: "false",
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
    rmSync(STATE_FILE, { force: true });
    rmSync(dataDir, { recursive: true, force: true });
    throw new Error(message);
  };

  const startedAt = Date.now();
  let setupToken: string | null = null;
  let setupUrl: string | null = null;
  while (!setupToken || !setupUrl) {
    if (child.exitCode !== null) {
      fail(`e2e server exited early (code ${child.exitCode}):\n${output}`);
    }
    if (existsSync(setupFile)) {
      try {
        const match = /^(\S+\/join\/(\S+))$/.exec(readFileSync(setupFile, "utf8").trim());
        setupUrl = match?.[1] ?? null;
        setupToken = match?.[2] ?? null;
      } catch {
        setupUrl = null;
        setupToken = null;
      }
    }
    if (!setupToken || !setupUrl) {
      if (Date.now() - startedAt > 60_000) {
        fail(`e2e server did not write a setup invite file:\n${output}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  if (output.includes(setupToken)) {
    fail("setup invite token appeared in server logs");
  }

  const state: E2eState = {
    baseUrl: BASE_URL,
    setupToken,
    setupUrl,
    dataDir,
    pid: child.pid ?? 0,
  };
  const stateDescriptor = openSync(
    STATE_FILE,
    constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    fchmodSync(stateDescriptor, 0o600);
    writeFileSync(stateDescriptor, JSON.stringify(state, null, 2), { encoding: "utf8" });
  } finally {
    closeSync(stateDescriptor);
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
