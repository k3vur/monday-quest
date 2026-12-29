import { Link } from "@tanstack/react-router";
import { BUDGET_PER_ROUND } from "../lib/config";

export interface DashboardVoteCtaProps {
  unspentPoints: number;
  prominent: boolean; // true when nothing is playing — the pick is urgent
}

// Entry point to the voting page. Prominence scales with urgency: a quiet
// link while a game is being played, a panel between games — strongest for
// members who haven't voted yet, since the vote is already running and their
// points decide the next pick.
export function DashboardVoteCta({ unspentPoints, prominent }: DashboardVoteCtaProps) {
  const budgetLine =
    unspentPoints > 0
      ? `${unspentPoints} of ${BUDGET_PER_ROUND} points left to cast`
      : `All ${BUDGET_PER_ROUND} points cast`;

  if (!prominent) {
    return (
      <Link
        to="/vote"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm transition-colors hover:border-violet-500/60"
      >
        <span className="text-zinc-300">
          Vote on the next game
          <span className="text-zinc-500"> — {budgetLine}.</span>
        </span>
        <span className="font-semibold text-violet-300">Open voting →</span>
      </Link>
    );
  }

  const border = unspentPoints === BUDGET_PER_ROUND ? "border-violet-500" : "border-violet-700/60";

  return (
    <section className={`rounded-xl border ${border} bg-violet-500/10 p-5`}>
      {unspentPoints === BUDGET_PER_ROUND ? (
        <>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
            You haven&apos;t voted yet — pick the next game
          </h2>
          <p className="mt-1 text-sm text-zinc-400">
            No game is on right now. Your points decide what the group plays next. {budgetLine}.
          </p>
        </>
      ) : unspentPoints > 0 ? (
        <>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
            We&apos;re between games — pick the next one
          </h2>
          <p className="mt-1 text-sm text-zinc-400">
            Your points decide what the group plays next. {budgetLine}.
          </p>
        </>
      ) : (
        <>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
            We&apos;re between games — pick the next one
          </h2>
          <p className="mt-1 text-sm text-zinc-400">
            All your points are cast. The admin picks and starts the next game when the group is ready.
          </p>
        </>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Link
          to="/vote"
          className="rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400"
        >
          Cast your points
        </Link>
        <Link
          to="/swipe"
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-violet-500 hover:text-violet-200"
        >
          Swipe the backlog
        </Link>
      </div>
    </section>
  );
}
