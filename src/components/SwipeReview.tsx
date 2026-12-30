import { Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { LOVE_LIMIT } from "../lib/config";
import { roundQueryOptions } from "../lib/queries";
import type { SwipeCard } from "../lib/types";
import { mergeLikedCards } from "./SwipeSession";
import { VotingBreakdownBadge } from "./VotingBreakdownBadge";
import { VotingVoteControls } from "./VotingVoteControls";

export interface SwipeReviewProps {
  liked: readonly SwipeCard[];
  onRefresh: () => void;
}

export function SwipeReview({
  liked,
  onRefresh,
}: SwipeReviewProps) {
  // Read round data from Query cache so optimistic vote updates are visible
  const { data: round } = useSuspenseQuery(roundQueryOptions);
  const lovesLeft = round.round.lovesLeft;
  // Merge liked cards with fresh ranked data from cache
  const freshRanked = round.ranked;
  const cards = mergeLikedCards(liked, freshRanked);

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Your likes</h1>
        <p className="text-sm text-zinc-400">
          Mark the games you liked — ok or love. You can change votes any time until the pick.
        </p>
      </header>

      <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3">
        <p className="text-sm font-semibold text-zinc-200">Loves left</p>
        <p className="text-sm text-zinc-400">
          <span className="text-lg font-semibold tabular-nums text-violet-300">
            {lovesLeft}
          </span>{" "}
          / {LOVE_LIMIT}
        </p>
      </section>

      {cards.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/60 p-5 text-center">
          <p className="text-sm font-semibold text-zinc-200">No likes this session.</p>
          <p className="mt-1 text-sm text-zinc-400">
            You passed on everything you saw. Run Tinder Mode again later or browse the backlog directly.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {cards.map((card) => (
            <li
              key={card.id}
              className="flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3">
                {card.coverThumb ? (
                  <img
                    src={card.coverThumb}
                    alt=""
                    className="h-14 w-24 shrink-0 rounded-md object-cover"
                  />
                ) : (
                  <span className="flex h-14 w-24 shrink-0 items-center justify-center rounded-md bg-zinc-800 text-lg font-bold text-violet-500/60">
                    {card.title.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0">
                  <Link
                    to="/games/$id"
                    params={{ id: card.id }}
                    className="line-clamp-1 text-sm font-semibold text-zinc-100 transition-colors hover:text-violet-300"
                  >
                    {card.title}
                  </Link>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                    <span>
                      {card.score} {card.score === 1 ? "point" : "points"} from the group
                    </span>
                    <VotingBreakdownBadge loves={card.loves} oks={card.oks} heat={card.heat} />
                  </p>
                  {card.blocked ? (
                    <span className="mt-1 inline-flex rounded-full border border-red-700 bg-red-950/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-300">
                      Blocked — {card.flagCount} nope flags
                    </span>
                  ) : null}
                </div>
              </div>
              <VotingVoteControls
                gameId={card.id}
                myVote={card.myVote}
                lovesLeft={lovesLeft}
                onDone={onRefresh}
              />
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Link
          to="/backlog"
          className="rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400"
        >
          Back to backlog
        </Link>
      </div>
    </div>
  );
}
