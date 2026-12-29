import { Link } from "@tanstack/react-router";
import { NOPE_BLOCK_THRESHOLD } from "../lib/config";
import type { GameSummary } from "../lib/types";
import type { StandingEntry } from "../server/voting/engine";
import { VotingBreakdownBadge } from "./VotingBreakdownBadge";
import { VotingScoreBar } from "./VotingScoreBar";

export interface NextStandingsListProps {
  standings: readonly StandingEntry[];
  gamesById: ReadonlyMap<string, GameSummary>;
}

export function NextStandingsList({ standings, gamesById }: NextStandingsListProps) {
  if (standings.length === 0) {
    return (
      <section className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/60 p-6 text-center">
        <p className="text-sm font-semibold text-zinc-200">
          There are no games in the frozen standings.
        </p>
        <p className="mt-1 text-sm text-zinc-400">
          Nothing was up for a vote when the round closed. Add a game so the group has something to
          pick.
        </p>
        <Link
          to="/games/new"
          className="mt-4 inline-flex rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400"
        >
          Add a game
        </Link>
      </section>
    );
  }

  const maxScore = standings.reduce((max, entry) => Math.max(max, entry.score), 0);

  return (
    <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5">
      <h2 className="text-sm font-semibold text-zinc-200">Frozen standings</h2>
      <p className="mt-0.5 text-xs text-zinc-500">
        Scores and flags are locked from when the vote closed.
      </p>
      <ol className="mt-4 space-y-3">
        {standings.map((entry, index) => {
          const game = gamesById.get(entry.gameId) ?? null;
          const blocked = entry.flagCount >= NOPE_BLOCK_THRESHOLD;
          return (
            <li
              key={entry.gameId}
              className="flex flex-col gap-2 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3 sm:flex-row sm:items-center sm:gap-4"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="w-5 shrink-0 text-right text-sm font-semibold tabular-nums text-zinc-500">
                  {index + 1}
                </span>
                <div className="min-w-0 flex-1">
                  {game ? (
                    <Link
                      to="/games/$id"
                      params={{ id: game.id }}
                      className="line-clamp-1 text-sm font-semibold text-zinc-100 transition-colors hover:text-violet-300"
                    >
                      {game.title}
                    </Link>
                  ) : (
                    <span className="line-clamp-1 text-sm font-semibold text-zinc-400">
                      Removed game
                    </span>
                  )}
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                    <VotingBreakdownBadge loves={entry.loves} oks={entry.oks} heat={entry.heat} />
                    <span>
                      {entry.flagCount} {entry.flagCount === 1 ? "nope flag" : "nope flags"}
                    </span>
                    {blocked ? (
                      <span className="rounded-full bg-red-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-300">
                        Blocked
                      </span>
                    ) : null}
                  </p>
                </div>
              </div>
              <div className="w-full sm:w-56">
                <VotingScoreBar
                  score={entry.score}
                  maxScore={Math.max(maxScore, 1)}
                  blocked={blocked}
                />
                {blocked ? (
                  <p className="mt-1 text-[11px] text-red-400">
                    Blocked by group nopes — excluded from pre-selection.
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
