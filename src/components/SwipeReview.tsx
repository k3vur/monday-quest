import { Link } from "@tanstack/react-router";
import { BUDGET_PER_ROUND } from "../lib/config";
import type { GameSummary, SwipeCard } from "../lib/types";
import { mergeLikedCards } from "./SwipeSession";
import { VotingCastStepper } from "./VotingCastStepper";

export interface SwipeReviewProps {
  liked: readonly SwipeCard[];
  ranked: readonly GameSummary[];
  unspentPoints: number;
  onRefresh: () => void;
}

export function SwipeReview({
  liked,
  ranked,
  unspentPoints,
  onRefresh,
}: SwipeReviewProps) {
  const cards = mergeLikedCards(liked, ranked);

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Your likes</h1>
        <p className="text-sm text-zinc-400">
          Assign points from your budget to the games you liked. Liking alone never votes — you
          can keep changing your points from the backlog later.
        </p>
      </header>

      <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3">
        <p className="text-sm font-semibold text-zinc-200">Remaining budget</p>
        <p className="text-sm text-zinc-400">
          <span className="text-lg font-semibold tabular-nums text-violet-300">
            {unspentPoints}
          </span>{" "}
          / {BUDGET_PER_ROUND} points left
        </p>
      </section>

      {cards.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/60 p-5 text-center">
          <p className="text-sm font-semibold text-zinc-200">No likes this session.</p>
          <p className="mt-1 text-sm text-zinc-400">
            You passed on everything you saw. Swipe again later or browse the backlog directly.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {cards.map((card) => (
            <li
              key={card.id}
              className="flex flex-col gap-3 rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:flex-row sm:items-center"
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
                  <p className="mt-0.5 text-xs text-zinc-500">
                    {card.platform || "Platform TBD"} · {card.score}{" "}
                    {card.score === 1 ? "point" : "points"} from the group
                  </p>
                  {card.blocked ? (
                    <span className="mt-1 inline-flex rounded-full border border-red-700 bg-red-950/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-300">
                      Blocked — {card.flagCount} nope flags
                    </span>
                  ) : null}
                </div>
              </div>
              <VotingCastStepper
                gameId={card.id}
                myPoints={card.myPoints}
                unspentPoints={unspentPoints}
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
