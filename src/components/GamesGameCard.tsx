import { Link } from "@tanstack/react-router";
import type { GameSummary } from "../lib/types";
import { GamesPlayersLabel } from "./GamesPlayersLabel";
import { GamesStatusBadge } from "./GamesStatusBadge";
import { VotingCastStepper } from "./VotingCastStepper";
import { VotingNopeToggle } from "./VotingNopeToggle";
import { VotingScoreBar } from "./VotingScoreBar";

export interface GamesGameCardProps {
  game: GameSummary;
  unspentPoints: number;
  maxScore?: number;
}

export function GamesGameCard({ game, unspentPoints, maxScore }: GamesGameCardProps) {
  const isBacklog = game.status === "backlog";
  const scoreCeiling = Math.max(maxScore ?? game.score, game.score, 1);

  return (
    <article className="flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 transition-colors hover:border-violet-500/50">
      <Link
        to="/games/$id"
        params={{ id: game.id }}
        className="group block focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
      >
        <div className="relative aspect-video w-full overflow-hidden bg-zinc-800/60">
          {game.coverThumb ? (
            <img
              src={game.coverThumb}
              alt={game.title}
              loading="lazy"
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-950/70 via-zinc-900 to-zinc-950">
              <span className="text-4xl font-bold tracking-tight text-violet-500/50">
                {game.title.slice(0, 1).toUpperCase()}
              </span>
            </div>
          )}
          <span className="absolute left-2 top-2">
            <GamesStatusBadge status={game.status} />
          </span>
          {game.screenshotCount > 1 ? (
            <span className="absolute bottom-2 right-2 rounded-md bg-zinc-950/75 px-1.5 py-0.5 text-[11px] font-medium text-zinc-300">
              {game.screenshotCount} shots
            </span>
          ) : null}
        </div>
        <div className="space-y-1 px-4 pt-3">
          <h3 className="line-clamp-2 text-base font-semibold leading-snug text-zinc-100 group-hover:text-violet-300">
            {game.title}
          </h3>
          <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-zinc-400">
            <span className="truncate">{game.platform || "Platform TBD"}</span>
            {game.minPlayers !== null || game.maxPlayers !== null ? (
              <>
                <span aria-hidden="true">·</span>
                <GamesPlayersLabel minPlayers={game.minPlayers} maxPlayers={game.maxPlayers} />
              </>
            ) : null}
          </p>
        </div>
      </Link>

      <div className="mt-auto space-y-3 px-4 pb-4 pt-3">
        <VotingScoreBar
          score={game.score}
          maxScore={scoreCeiling}
          blocked={game.blocked}
        />
        {isBacklog ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <VotingCastStepper
              gameId={game.id}
              myPoints={game.myPoints}
              unspentPoints={unspentPoints}
            />
            <VotingNopeToggle
              gameId={game.id}
              myFlag={game.myFlag}
              flagCount={game.flagCount}
            />
          </div>
        ) : game.flagCount > 0 ? (
          <p className="text-xs text-red-300">
            {game.flagCount} nope {game.flagCount === 1 ? "flag" : "flags"}
          </p>
        ) : null}
      </div>
    </article>
  );
}
