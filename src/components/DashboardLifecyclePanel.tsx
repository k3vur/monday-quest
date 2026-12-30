import { useState } from "react";
import { useSuspenseQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useFinishGame, usePickNow } from "../lib/mutations";
import { gamesQueryOptions } from "../lib/queries";
import { JUICE } from "./juice/timing";

export interface DashboardLifecyclePanelProps {
  isAdmin: boolean;
  playing: boolean;
  picking: boolean;
  onFinished?: (gameId: string) => void;
}

export function DashboardLifecyclePanel({
  isAdmin,
  playing,
  picking,
  onFinished,
}: DashboardLifecyclePanelProps) {
  if (!isAdmin) return null;
  if (playing) return <FinishGamePanel onFinished={onFinished} />;
  if (!picking) return <PickNowPanel />;
  return null;
}

function FinishGamePanel({ onFinished }: { onFinished?: (gameId: string) => void }) {
  const { data: games } = useSuspenseQuery(gamesQueryOptions);
  const playingGame = games.find((game) => game.status === "playing");
  const finishMutation = useFinishGame();
  const [error, setError] = useState<string | null>(null);
  const pending = finishMutation.isPending;

  function finish() {
    if (pending || !playingGame) return;
    setError(null);
    finishMutation.mutate(
      { gameId: playingGame.id },
      {
        onSuccess: () => {
          // GG! stamp fires after server confirms (juice timing rule)
          onFinished?.(playingGame.id);
        },
        onError: (err) => {
          setError(err instanceof Error ? err.message : "Could not finish the game.");
        },
      },
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
      <div className="space-y-1">
        <p className="text-sm font-semibold text-zinc-200">Finished this game?</p>
        <p className="text-xs text-zinc-500">
          Finishing keeps the vote open — vote for the next game.
        </p>
      </div>
      <motion.button
        type="button"
        onClick={finish}
        disabled={pending}
        whileTap={{ scale: JUICE.pressScale }}
        className="rounded-lg border border-violet-700 bg-violet-500/15 px-4 py-2 text-sm font-semibold text-violet-200 transition-colors hover:bg-violet-500/25 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? "Finishing..." : "Finish game"}
      </motion.button>
      {error ? (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function PickNowPanel() {
  const pickNowMutation = usePickNow();
  const [error, setError] = useState<string | null>(null);
  const pending = pickNowMutation.isPending;

  function handlePickNow() {
    if (pending) return;
    const confirmed = window.confirm(
      "Close voting now? Everyone's votes freeze and the standings become final.",
    );
    if (!confirmed) return;
    setError(null);
    pickNowMutation.mutate(undefined, {
      onError: (err) => {
        setError(err instanceof Error ? err.message : "Could not close the vote.");
      },
    });
  }

  return (
    <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4">
      <div className="space-y-1">
        <p className="text-sm font-semibold text-zinc-200">Ready to pick?</p>
        <p className="text-xs text-zinc-500">
          Close the vote and freeze the standings — the top eligible game is preselected.
        </p>
      </div>
      <motion.button
        type="button"
        onClick={handlePickNow}
        disabled={pending}
        whileTap={{ scale: JUICE.pressScale }}
        className="rounded-lg border border-red-800 bg-red-950/50 px-3 py-1.5 text-xs font-semibold text-red-300 transition-colors hover:bg-red-900/60 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? "Closing..." : "Pick now"}
      </motion.button>
      {error ? (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
