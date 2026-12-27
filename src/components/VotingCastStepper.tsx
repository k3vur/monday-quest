import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { PER_GAME_CAP } from "../lib/config";
import { castPoints, uncastPoint } from "../server/voting/fns";

export interface VotingCastStepperProps {
  gameId: string;
  myPoints: number;
  unspentPoints: number;
  onDone?: () => void;
}

export function VotingCastStepper({
  gameId,
  myPoints,
  unspentPoints,
  onDone,
}: VotingCastStepperProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await action();
      await router.invalidate();
      onDone?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update your points.",
      );
    } finally {
      setPending(false);
    }
  }

  const remainingForGame = Math.max(0, PER_GAME_CAP - myPoints);
  const canAddOne = unspentPoints >= 1 && remainingForGame >= 1;
  const canAddThree = unspentPoints >= 3 && remainingForGame >= 3;
  const canRemoveOne = myPoints >= 1;

  return (
    <div className="space-y-1">
      <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1">
        <button
          type="button"
          onClick={() => run(() => uncastPoint({ data: { gameId } }))}
          disabled={pending || !canRemoveOne}
          aria-label="Remove one point"
          className="rounded-md px-2 py-1 text-xs font-semibold text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
        >
          −1
        </button>
        <span
          aria-label="My points on this game"
          className="min-w-8 text-center text-sm font-semibold tabular-nums text-violet-300"
        >
          {myPoints}
        </span>
        <button
          type="button"
          onClick={() =>
            run(() => castPoints({ data: { gameId, points: 1 } }))
          }
          disabled={pending || !canAddOne}
          aria-label="Cast one point"
          className="rounded-md px-2 py-1 text-xs font-semibold text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
        >
          +1
        </button>
        <button
          type="button"
          onClick={() =>
            run(() => castPoints({ data: { gameId, points: 3 } }))
          }
          disabled={pending || !canAddThree}
          className="rounded-md bg-violet-500/15 px-2 py-1 text-xs font-semibold text-violet-300 transition-colors hover:bg-violet-500/25 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Cast 3
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
