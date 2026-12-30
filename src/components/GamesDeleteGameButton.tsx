import { useState } from "react";
import { motion } from "motion/react";
import { JUICE } from "./juice/timing";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { deleteGame } from "../server/games/fns";

export interface GamesDeleteGameButtonProps {
  gameId: string;
  title: string;
}

export function GamesDeleteGameButton({ gameId, title }: GamesDeleteGameButtonProps) {
  const router = useRouter();
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (pending) return;
    const confirmed = window.confirm(
      `Delete "${title}" for everyone? Its votes, flags, swipes and screenshots will be removed.`,
    );
    if (!confirmed) return;
    setPending(true);
    setError(null);
    try {
      await deleteGame({ data: { id: gameId } });
      await router.invalidate();
      await navigate({ to: "/backlog" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the game.");
      setPending(false);
    }
  }

  return (
    <div className="inline-flex flex-col items-start gap-1">
      <motion.button whileTap={{ scale: JUICE.pressScale }}
        type="button"
        onClick={remove}
        disabled={pending}
        className="rounded-lg border border-red-900 bg-red-950/50 px-3 py-1.5 text-xs font-semibold text-red-300 transition-colors hover:bg-red-900/60 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? "Deleting..." : "Delete game"}
      </motion.button>
      {error ? (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
