import { motion } from "motion/react";
import { LOVE_LIMIT } from "../lib/config";

function Tick({ value, className }: { value: number; className?: string }) {
  return (
    <motion.span
      key={value}
      className={className}
      style={{ display: "inline-block" }}
      initial={{ scale: 1.4 }}
      animate={{ scale: 1 }}
      transition={{ type: "spring", stiffness: 500, damping: 25 }}
    >
      {value}
    </motion.span>
  );
}

export interface VotingLovesCounterProps {
  lovesLeft: number;
}

/**
 * The loves-left readout with a tick animation when the number changes.
 * Rendered strings must stay byte-identical to the pre-juice copy — the e2e
 * smoke suite asserts them.
 */
export function VotingLovesCounter({ lovesLeft }: VotingLovesCounterProps) {
  return (
    <p className="text-sm text-zinc-400">
      You have <Tick value={lovesLeft} /> of {LOVE_LIMIT} loves left — likes are unlimited.
    </p>
  );
}
