import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import type { GameSummary } from "../lib/types";
import { setVote } from "../server/voting/fns";

export interface VotingVoteControlsProps {
  gameId: string;
  myVote: GameSummary["myVote"];
  lovesLeft: number;
  onDone?: () => void;
}

export function VotingVoteControls({
  gameId,
  myVote,
  lovesLeft,
  onDone,
}: VotingVoteControlsProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(level: "ok" | "love" | "none") {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await setVote({ data: { gameId, level } });
      await router.invalidate();
      onDone?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save that vote.",
      );
    } finally {
      setPending(false);
    }
  }

  const loveBlocked = lovesLeft === 0 && myVote !== "love";

  return (
    <div className="space-y-1">
      <div className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 p-1">
        <button
          type="button"
          onClick={() => run(myVote === "ok" ? "none" : "ok")}
          disabled={pending}
          aria-pressed={myVote === "ok"}
          className={
            myVote === "ok"
              ? "rounded-md bg-violet-500/25 px-2.5 py-1 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-500/35 disabled:cursor-not-allowed disabled:opacity-40"
              : "rounded-md px-2.5 py-1 text-xs font-semibold text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
          }
        >
          Ok
        </button>
        <button
          type="button"
          onClick={() => run(myVote === "love" ? "none" : "love")}
          disabled={pending || loveBlocked}
          aria-pressed={myVote === "love"}
          title={loveBlocked ? "Loves used" : undefined}
          className={
            myVote === "love"
              ? "rounded-md bg-violet-500/25 px-2.5 py-1 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-500/35 disabled:cursor-not-allowed disabled:opacity-40"
              : "rounded-md px-2.5 py-1 text-xs font-semibold text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
          }
        >
          ♥ Love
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
