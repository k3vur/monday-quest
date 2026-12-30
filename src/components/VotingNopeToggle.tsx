import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { NOPE_BLOCK_THRESHOLD } from "../lib/config";
import { flagGame, unflagGame } from "../server/voting/fns";

export interface VotingNopeToggleProps {
  gameId: string;
  myFlag: boolean;
  flagCount: number;
  onFlagged?: () => void;
}

export function VotingNopeToggle({
  gameId,
  myFlag,
  flagCount,
  onFlagged,
}: VotingNopeToggleProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = flagCount >= NOPE_BLOCK_THRESHOLD;

  async function toggle() {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      if (myFlag) {
        await unflagGame({ data: { gameId } });
      } else {
        await flagGame({ data: { gameId } });
        onFlagged?.();
      }
      await router.invalidate();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update your nope flag.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="inline-flex flex-col items-end gap-0.5">
      <button
        type="button"
        onClick={toggle}
        disabled={pending}
        aria-pressed={myFlag}
        className={
          myFlag
            ? "inline-flex min-w-[5.5rem] items-center justify-center gap-1.5 rounded-lg border border-red-800 bg-red-950/60 px-2.5 py-1 text-xs font-semibold text-red-300 transition-colors hover:bg-red-900/60 disabled:cursor-not-allowed disabled:opacity-50"
            : "inline-flex min-w-[5.5rem] items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-xs font-semibold text-zinc-400 transition-colors hover:border-red-900 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-50"
        }
      >
        <span>{myFlag ? "Noped" : "Nope"}</span>
        {flagCount > 0 ? (
          <span
            className={
              blocked
                ? "rounded bg-red-500/20 px-1 text-[10px] text-red-300"
                : "rounded bg-zinc-800 px-1 text-[10px] text-zinc-400"
            }
          >
            {flagCount}
          </span>
        ) : null}
      </button>
      {blocked ? (
        <span className="text-[10px] font-semibold uppercase tracking-wide text-red-400">
          Blocked
        </span>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
