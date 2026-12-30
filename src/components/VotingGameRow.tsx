import { useState } from "react";
import { Link } from "@tanstack/react-router";
import type { GameSummary } from "../lib/types";
import { JUICE } from "./juice/timing";
import { ShakeRow } from "./juice/primitives";
import { VotingBreakdownBadge } from "./VotingBreakdownBadge";
import { VotingNopeToggle } from "./VotingNopeToggle";
import { VotingScoreBar } from "./VotingScoreBar";
import { VotingVoteControls } from "./VotingVoteControls";

export interface VotingGameRowProps {
  game: GameSummary;
  lovesLeft: number;
  maxScore: number;
}

// One compact ballot row for the vote page: cover, title, honest breakdown,
// score bar, and the three vote actions. Pointy, not a poster.
export function VotingGameRow({ game, lovesLeft, maxScore }: VotingGameRowProps) {
  const [shake, setShake] = useState(false);
  return (
    <li>
      <ShakeRow shake={shake}>
        <div
          className={`rounded-xl border bg-zinc-900 px-3 py-2 transition-colors hover:border-zinc-700 ${
            shake ? "border-red-500" : "border-zinc-800"
          }`}
        >
          {/* Top row: thumbnail + title/breakdown + score */}
          <div className="flex items-center gap-3">
            <Link
              to="/games/$id"
              params={{ id: game.id }}
              className="flex min-w-0 flex-1 items-center gap-3"
            >
              {game.coverThumb ? (
                <img
                  src={game.coverThumb}
                  alt=""
                  loading="lazy"
                  className="h-14 w-14 shrink-0 rounded-lg object-cover"
                />
              ) : (
                <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-zinc-800 text-lg font-bold text-violet-500/60">
                  {game.title.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="line-clamp-1 text-sm font-semibold text-zinc-100 transition-colors hover:text-violet-300">
                    {game.title}
                  </span>
                  {game.blocked ? (
                    <span className="rounded-full border border-red-700 bg-red-950/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-300">
                      Blocked
                    </span>
                  ) : null}
                </span>
                <span className="mt-0.5 block">
                  <VotingBreakdownBadge loves={game.loves} oks={game.oks} heat={game.heat} />
                </span>
              </span>
            </Link>
            {/* Score number, right-aligned */}
            <span className="shrink-0 text-right">
              <span className="block text-lg font-bold tabular-nums text-zinc-100">
                {game.score}
              </span>
              <span className="block text-[10px] text-zinc-500">pts</span>
            </span>
          </div>

          {/* Score bar, full width */}
          <div className="mt-2">
            <VotingScoreBar
              score={game.score}
              maxScore={Math.max(maxScore, game.score, 1)}
              blocked={game.blocked}
            />
          </div>

          {/* Bottom row: vote controls + nope */}
          <div className="mt-2 flex items-center justify-between gap-2">
            <VotingVoteControls
              gameId={game.id}
              myVote={game.myVote}
              lovesLeft={lovesLeft}
            />
            <VotingNopeToggle
              gameId={game.id}
              myFlag={game.myFlag}
              flagCount={game.flagCount}
              onFlagged={() => {
                setShake(true);
                setTimeout(() => setShake(false), JUICE.nopeShakeMs);
              }}
            />
          </div>
        </div>
      </ShakeRow>
    </li>
  );
}
