import { readFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

interface E2eState {
  baseUrl: string;
  setupToken: string;
  setupUrl: string;
  dataDir: string;
  pid: number;
}

function readState(): E2eState | null {
  const stateFile = join(tmpdir(), "games-backlog-e2e-state.json");
  try {
    return JSON.parse(readFileSync(stateFile, "utf-8")) as E2eState;
  } catch {
    return null;
  }
}

async function waitForExit(pid: number): Promise<void> {
  for (let i = 0; i < 50; i += 1) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    void 0;
  }
}

async function globalTeardown(): Promise<void> {
  const state = readState();
  if (!state) return;
  if (state.pid) {
    try {
      process.kill(state.pid, "SIGTERM");
    } catch {
      void 0;
    }
    await waitForExit(state.pid);
  }
  rmSync(state.dataDir, { recursive: true, force: true });
  unlinkSync(join(tmpdir(), "games-backlog-e2e-state.json"));
}

export default globalTeardown;
