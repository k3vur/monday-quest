import { Link } from "@tanstack/react-router";
import type { GameSummary } from "../lib/types";
import { GamesLifecycleActions } from "./GamesLifecycleActions";
import { GamesPlayersLabel } from "./GamesPlayersLabel";
import { GamesStatusBadge } from "./GamesStatusBadge";

export interface DashboardPlayingCardProps {
  game: GameSummary;
}

export function DashboardPlayingCard({ game }: DashboardPlayingCardProps) {
  return (
    <section className="space-y-3">
      <article className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900">
        <div className="flex flex-col gap-4 p-4 sm:flex-row">
          <Link
            to="/games/$id"
            params={{ id: game.id }}
            className="block aspect-video w-full shrink-0 overflow-hidden rounded-lg bg-zinc-800/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 sm:w-48"
          >
            {game.coverThumb ? (
              <img
                src={game.coverThumb}
                alt={game.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <span className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-950/70 via-zinc-900 to-zinc-950 text-3xl font-bold text-violet-500/50">
                {game.title.slice(0, 1).toUpperCase()}
              </span>
            )}
          </Link>
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <GamesStatusBadge status={game.status} />
              <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                Now playing
              </span>
            </div>
            <h2 className="text-xl font-semibold leading-snug tracking-tight">
              <Link
                to="/games/$id"
                params={{ id: game.id }}
                className="text-zinc-100 transition-colors hover:text-violet-300"
              >
                {game.title}
              </Link>
            </h2>
            <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-zinc-400">
              <span className="truncate">{game.platform || "Platform TBD"}</span>
              {game.minPlayers !== null || game.maxPlayers !== null ? (
                <>
                  <span aria-hidden="true">·</span>
                  <GamesPlayersLabel
                    minPlayers={game.minPlayers}
                    maxPlayers={game.maxPlayers}
                  />
                </>
              ) : null}
            </p>
          </div>
        </div>
      </article>
      <GamesLifecycleActions gameId={game.id} status={game.status} />
    </section>
  );
}
