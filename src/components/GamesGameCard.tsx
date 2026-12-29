import { useState } from "react";
import { Link } from "@tanstack/react-router";
import type { GameSummary } from "../lib/types";
import { rawgGameUrl } from "../lib/rawg";
import { GamesStatusBadge } from "./GamesStatusBadge";
import { MediaTrailerEmbed } from "./MediaTrailerEmbed";
import { VotingNopeToggle } from "./VotingNopeToggle";
import { VotingScoreBar } from "./VotingScoreBar";
import { VotingVoteControls } from "./VotingVoteControls";

export interface GamesGameCardProps {
  game: GameSummary;
  lovesLeft: number;
  maxScore?: number;
  // Read-only variant for the scoreboard page: no voting controls, just
  // my vote and flags.
  readOnly?: boolean;
}

export function GamesGameCard({
  game,
  lovesLeft,
  maxScore,
  readOnly = false,
}: GamesGameCardProps) {
  const isBacklog = game.status === "backlog";
  const scoreCeiling = Math.max(maxScore ?? game.score, game.score, 1);
  const [showTrailer, setShowTrailer] = useState(false);
  const hasTrailer = game.trailerYoutubeId !== null;

  return (
    <article className="flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900 transition-colors hover:border-violet-500/50">
      <Link
        to="/games/$id"
        params={{ id: game.id }}
        className="group block focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
      >
        <div className="relative aspect-video w-full overflow-hidden bg-zinc-800/60">
          {showTrailer && game.trailerYoutubeId ? (
            <MediaTrailerEmbed youtubeId={game.trailerYoutubeId} />
          ) : game.coverThumb ? (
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
        </div>
      </Link>

      <div className="mt-auto space-y-3 px-4 pb-4 pt-3">
        <VotingScoreBar
          score={game.score}
          maxScore={scoreCeiling}
          blocked={game.blocked}
        />
        {hasTrailer || game.rawgSlug ? (
          <div className="flex flex-wrap items-center gap-3 text-xs font-medium">
            {hasTrailer ? (
              <button
                type="button"
                onClick={() => setShowTrailer((value) => !value)}
                aria-pressed={showTrailer}
                className="inline-flex items-center gap-1 text-zinc-400 transition-colors hover:text-violet-300"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  className="h-3 w-3"
                  aria-hidden="true"
                >
                  <path d="M8 5v14l11-7z" />
                </svg>
                {showTrailer ? "Hide trailer" : "Trailer"}
              </button>
            ) : null}
            {game.rawgSlug ? (
              <a
                href={rawgGameUrl(game.rawgSlug)}
                target="_blank"
                rel="noreferrer"
                className="text-zinc-500 transition-colors hover:text-violet-300"
              >
                RAWG ↗
              </a>
            ) : null}
          </div>
        ) : null}
        {readOnly ? (
          <p className="text-xs text-zinc-500">
            {game.myVote !== null ? (
              <>
                <span className="font-semibold text-zinc-300">
                  {game.myVote === "love" ? "♥ from you" : "ok from you"}
                </span>
                {game.flagCount > 0 ? " · " : null}
              </>
            ) : null}
            {game.flagCount > 0 ? (
              <span className="text-red-300/80">
                {game.flagCount} {game.flagCount === 1 ? "nope flag" : "nope flags"}
              </span>
            ) : null}
          </p>
        ) : isBacklog ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <VotingVoteControls
              gameId={game.id}
              myVote={game.myVote}
              lovesLeft={lovesLeft}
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
