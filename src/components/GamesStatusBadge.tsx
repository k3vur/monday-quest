import type { GameStatus } from "../lib/types";

const STATUS_STYLES: Record<GameStatus, string> = {
  backlog: "border-zinc-700 bg-zinc-800/60 text-zinc-300",
  chosen: "border-violet-700 bg-violet-500/15 text-violet-300",
  playing: "border-emerald-800 bg-emerald-500/15 text-emerald-300",
  finished: "border-zinc-700 bg-zinc-800 text-zinc-400",
};

const STATUS_LABELS: Record<GameStatus, string> = {
  backlog: "Backlog",
  chosen: "Chosen",
  playing: "Playing",
  finished: "Finished",
};

export interface GamesStatusBadgeProps {
  status: GameStatus;
}

export function GamesStatusBadge({ status }: GamesStatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${STATUS_STYLES[status]}`}
    >
      {STATUS_LABELS[status]}
    </span>
  );
}
