import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import type { GameStatus } from "../lib/types";
import { finishGame } from "../server/games/fns";

export interface GamesLifecycleActionsProps {
  gameId: string;
  status: GameStatus;
}

export function GamesLifecycleActions({ gameId, status }: GamesLifecycleActionsProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function finish() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await finishGame({
        data: { gameId },
      });
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not finish the game.");
    } finally {
      setPending(false);
    }
  }

  if (status === "playing") {
    return (
      <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
        <div className="space-y-1">
          <p className="text-sm font-semibold text-zinc-200">Finished this game?</p>
          <p className="text-xs text-zinc-500">
            Finishing keeps the vote open — cast your points for the next game.
          </p>
        </div>
        <button
          type="button"
          onClick={finish}
          disabled={pending}
          className="rounded-lg border border-violet-700 bg-violet-500/15 px-4 py-2 text-sm font-semibold text-violet-200 transition-colors hover:bg-violet-500/25 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? "Finishing..." : "Finish game"}
        </button>
        {error ? (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  return null;
}
