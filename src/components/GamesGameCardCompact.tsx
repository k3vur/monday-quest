import { Link } from "@tanstack/react-router";
import type { GameSummary } from "../lib/types";
import { GamesStatusBadge } from "./GamesStatusBadge";

export interface GamesGameCardCompactProps {
  game: GameSummary;
  rank?: number;
  // Hidden on surfaces where every card shares one status (e.g. the backlog
  // page, whose ranked list is backlog-only) — the pill would be redundant.
  showStatus?: boolean;
}

/** Compact 2-column grid card — cover, title, score. Tap for full detail. */
export function GamesGameCardCompact({ game, rank, showStatus = true }: GamesGameCardCompactProps) {
  return (
    <Link
      to="/games/$id"
      params={{ id: game.id }}
      className="group block focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 rounded-xl"
    >
      <article className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 transition-colors hover:border-violet-500/50">
        <div className="relative aspect-square w-full overflow-hidden bg-zinc-800/60">
          {game.coverThumb ? (
            <img
              src={game.coverThumb}
              alt={game.title}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-950/70 via-zinc-900 to-zinc-950">
              <span className="text-3xl font-bold tracking-tight text-violet-500/50">
                {game.title.slice(0, 1).toUpperCase()}
              </span>
            </div>
          )}
          {showStatus && (
            <span className="absolute left-1.5 top-1.5">
              <GamesStatusBadge status={game.status} />
            </span>
          )}
          {rank !== undefined && (
            <span className="absolute right-1.5 top-1.5 rounded-md bg-zinc-950/75 px-1.5 py-0.5 text-[10px] font-bold text-violet-400">
              #{rank}
            </span>
          )}
          <span className="absolute bottom-1.5 right-1.5 rounded-md bg-zinc-950/75 px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-zinc-200">
            {game.score} pts
          </span>
        </div>
        <div className="px-2.5 py-2">
          <h3 className="line-clamp-2 text-xs font-semibold leading-snug text-zinc-100 group-hover:text-violet-300">
            {game.title}
          </h3>
        </div>
      </article>
    </Link>
  );
}
