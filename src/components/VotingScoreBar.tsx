import { motion } from "motion/react";

export interface VotingScoreBarProps {
  score: number;
  maxScore: number;
  blocked?: boolean;
}

export function VotingScoreBar({
  score,
  maxScore,
  blocked = false,
}: VotingScoreBarProps) {
  const percent =
    maxScore > 0
      ? Math.min(100, Math.max(0, Math.round((score / maxScore) * 100)))
      : 0;

  return (
    <div className="flex items-center gap-2">
      <div
        role="progressbar"
        aria-valuenow={score}
        aria-valuemin={0}
        aria-valuemax={Math.max(maxScore, score)}
        className="h-2.5 min-w-10 flex-1 overflow-hidden rounded-full bg-zinc-800"
      >
        <motion.div
          className={
            blocked
              ? "h-full w-full rounded-full bg-gradient-to-r from-red-700 to-red-500"
              : "h-full w-full rounded-full bg-gradient-to-r from-violet-600 to-fuchsia-500"
          }
          style={{ transformOrigin: "left" }}
          initial={false}
          animate={{ scaleX: percent / 100 }}
          transition={{ duration: 0.3, ease: "easeOut" }}
        />
      </div>
      <span
        className={
          blocked
            ? "min-w-6 text-right text-sm font-semibold tabular-nums text-red-300"
            : "min-w-6 text-right text-sm font-semibold tabular-nums text-zinc-200"
        }
      >
        {Math.round(score)}
      </span>
    </div>
  );
}
