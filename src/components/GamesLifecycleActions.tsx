import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import type { GameStatus } from "../lib/types";
import { finishGame, startPlaying } from "../server/games/fns";

export interface GamesLifecycleActionsProps {
  gameId: string;
  status: GameStatus;
}

export function GamesLifecycleActions({ gameId, status }: GamesLifecycleActionsProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [stars, setStars] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await startPlaying({ data: { gameId } });
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the game.");
    } finally {
      setPending(false);
    }
  }

  async function finish() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await finishGame({
        data: { gameId, stars: stars ?? undefined },
      });
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not finish the game.");
    } finally {
      setPending(false);
    }
  }

  if (status === "chosen") {
    return (
      <div className="space-y-2">
        <button
          type="button"
          onClick={start}
          disabled={pending}
          className="rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? "Starting..." : "Start playing"}
        </button>
        {error ? (
          <p role="alert" className="text-sm text-red-400">
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  if (status === "playing") {
    return (
      <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
        <div className="space-y-1">
          <p className="text-sm font-semibold text-zinc-200">Finished this game?</p>
          <p className="text-xs text-zinc-500">
            Optionally rate it from 1 to 5 stars. Finishing closes the vote when no other game is
            already chosen.
          </p>
        </div>
        <div className="flex items-center gap-1" role="group" aria-label="Rate the game before finishing">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              onClick={() => setStars(stars === star ? null : star)}
              disabled={pending}
              aria-label={`${star} ${star === 1 ? "star" : "stars"}`}
              aria-pressed={stars === star}
              className={
                star <= (stars ?? 0)
                  ? "rounded p-0.5 text-2xl leading-none text-violet-400 transition-colors hover:text-violet-300 disabled:cursor-not-allowed disabled:opacity-50"
                  : "rounded p-0.5 text-2xl leading-none text-zinc-600 transition-colors hover:text-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
              }
            >
              ★
            </button>
          ))}
          <span className="ml-1 text-xs text-zinc-500">
            {stars === null ? "No rating yet" : `Your rating: ${stars}/5`}
          </span>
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
