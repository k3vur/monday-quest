import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { motion } from "motion/react";
import type { GameSummary } from "../lib/types";
import { setVote } from "../server/voting/fns";
import { confirmThenCelebrate } from "./juice/flow";
import { JUICE } from "./juice/timing";
import { HeartBurst } from "./juice/primitives";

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
  const [celebrate, setCelebrate] = useState<"ok" | "love" | null>(null);

  async function run(level: "ok" | "love" | "none") {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await confirmThenCelebrate({
        mutate: async () => {
          await setVote({ data: { gameId, level } });
        },
        onConfirmed: () => {
          if (level === "none") return;
          setCelebrate(level);
          setTimeout(() => setCelebrate(null), JUICE.burstMs);
        },
        refresh: async () => {
          await router.invalidate();
        },
        settleMs: 0,
      });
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
        <motion.button
          type="button"
          onClick={() => run(myVote === "ok" ? "none" : "ok")}
          disabled={pending}
          aria-pressed={myVote === "ok"}
          whileTap={{ scale: JUICE.pressScale }}
          animate={celebrate === "ok" ? { scale: [1, 1.25, 1] } : { scale: 1 }}
          transition={{ duration: 0.3 }}
          className={
            myVote === "ok"
              ? "rounded-md bg-violet-500/25 px-2.5 py-1 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-500/35 disabled:cursor-not-allowed disabled:opacity-40"
              : "rounded-md px-2.5 py-1 text-xs font-semibold text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
          }
        >
          Ok
        </motion.button>
        <span className="relative inline-flex">
          <motion.button
            type="button"
            onClick={() => run(myVote === "love" ? "none" : "love")}
            disabled={pending || loveBlocked}
            aria-pressed={myVote === "love"}
            title={loveBlocked ? "Loves used" : undefined}
            whileTap={{ scale: JUICE.pressScale }}
            className={
              myVote === "love"
                ? "rounded-md bg-violet-500/25 px-2.5 py-1 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-500/35 disabled:cursor-not-allowed disabled:opacity-40"
                : "rounded-md px-2.5 py-1 text-xs font-semibold text-zinc-300 transition-colors hover:bg-zinc-800 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
            }
          >
            ♥ Love
          </motion.button>
          <HeartBurst show={celebrate === "love"} />
        </span>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
