import { Link } from "@tanstack/react-router";
import type { GameSummary } from "../lib/types";
import { VotingBreakdownBadge } from "./VotingBreakdownBadge";
import { VotingScoreBar } from "./VotingScoreBar";

export interface DashboardStandingsPreviewProps {
  ranked: readonly GameSummary[]; // score-sorted backlog summaries
  limit?: number;
}

// Compact live scoreboard for the landing page: the current top games of the
// always-open vote. Read-only — voting lives on /vote, details on /backlog.
export function DashboardStandingsPreview({
  ranked,
  limit = 5,
}: DashboardStandingsPreviewProps) {
  const top = ranked.slice(0, limit);
  if (top.length === 0) return null;
  const maxScore = top.reduce((max, game) => Math.max(max, game.score), 0);

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-200">The vote so far</h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            Live standings — they change as the group votes.
          </p>
        </div>
        <Link
          to="/backlog"
          className="text-xs font-semibold text-violet-300 transition-colors hover:text-violet-200"
        >
          All scores →
        </Link>
      </div>
      <ol className="mt-4 space-y-2">
        {top.map((game, index) => (
          <li
            key={game.id}
            className="flex items-center gap-3 rounded-lg border border-zinc-800/80 bg-zinc-950/40 px-3 py-2"
          >
            <span className="w-4 shrink-0 text-right text-xs font-semibold tabular-nums text-zinc-500">
              {index + 1}
            </span>
            <Link
              to="/games/$id"
              params={{ id: game.id }}
              className="shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            >
              {game.coverThumb ? (
                <img
                  src={game.coverThumb}
                  alt=""
                  loading="lazy"
                  className="h-9 w-14 rounded object-cover"
                />
              ) : (
                <span className="flex h-9 w-14 items-center justify-center rounded bg-gradient-to-br from-violet-950/70 to-zinc-900 text-sm font-bold text-violet-500/70">
                  {game.title.slice(0, 1).toUpperCase()}
                </span>
              )}
            </Link>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex min-w-0 items-center gap-2">
                <Link
                  to="/games/$id"
                  params={{ id: game.id }}
                  className="min-w-0 break-words text-sm font-medium leading-snug text-zinc-200 transition-colors hover:text-violet-300"
                >
                  {game.title}
                </Link>
                <VotingBreakdownBadge loves={game.loves} oks={game.oks} heat={game.heat} />
                {game.blocked ? (
                  <span
                    title="Blocked by nope flags"
                    className="shrink-0 rounded-full border border-red-700 bg-red-950/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-300"
                  >
                    Blocked
                  </span>
                ) : game.flagCount > 0 ? (
                  <span className="shrink-0 text-[11px] text-red-300/80">
                    {game.flagCount} {game.flagCount === 1 ? "nope" : "nopes"}
                  </span>
                ) : null}
              </div>
              <VotingScoreBar
                score={game.score}
                maxScore={Math.max(maxScore, game.score, 1)}
                blocked={game.blocked}
              />
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
