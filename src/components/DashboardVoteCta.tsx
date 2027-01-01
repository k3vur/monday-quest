import { Link } from "@tanstack/react-router";
import { LOVE_LIMIT } from "../lib/config";

export interface DashboardVoteCtaProps {
  lovesLeft: number;
  prominent: boolean; // true when nothing is playing — the pick is urgent
}

// Entry point to the voting page. Prominence scales with urgency: a quiet
// link while a game is being played, a panel between games — strongest for
// members who haven't used their loves yet, since the vote is already
// running and their loves decide the next pick.
export function DashboardVoteCta({ lovesLeft, prominent }: DashboardVoteCtaProps) {
  const lovesLine =
    lovesLeft > 0
      ? `${lovesLeft} of ${LOVE_LIMIT} loves left — likes are unlimited`
      : `All ${LOVE_LIMIT} loves used — likes are open`;

  if (!prominent) {
    return (
      <Link
        to="/vote"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm transition-colors hover:border-violet-500/60"
      >
        <span className="text-zinc-300">
          Vote on the next game
          <span className="text-zinc-500"> — {lovesLine}.</span>
        </span>
        <span className="font-semibold text-violet-300">Open voting →</span>
      </Link>
    );
  }

  const border = lovesLeft === LOVE_LIMIT ? "border-violet-500" : "border-violet-700/60";

  return (
    <section className={`rounded-xl border ${border} bg-violet-500/10 p-5`}>
      {lovesLeft === LOVE_LIMIT ? (
        <>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
            You haven&apos;t used your loves yet — pick your {LOVE_LIMIT} favorites
          </h2>
          <p className="mt-1 text-sm text-zinc-400">
            No game is on right now. Your loves decide what the group plays next. {lovesLine}.
          </p>
        </>
      ) : lovesLeft > 0 ? (
        <>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
            We&apos;re between games — pick the next one
          </h2>
          <p className="mt-1 text-sm text-zinc-400">
            Your loves decide what the group plays next. {lovesLine}.
          </p>
        </>
      ) : (
        <>
          <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
            We&apos;re between games — pick the next one
          </h2>
          <p className="mt-1 text-sm text-zinc-400">
            All {LOVE_LIMIT} loves are used. The admin picks and starts the next game when the group is ready.
          </p>
        </>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Link
          to="/vote"
          className="rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400"
        >
          Vote
        </Link>
        <Link
          to="/swipe"
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-violet-500 hover:text-violet-200"
        >
          Tinder Mode
        </Link>
      </div>
    </section>
  );
}
