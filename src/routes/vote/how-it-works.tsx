import { createFileRoute, Link } from "@tanstack/react-router";
import {
  BUDGET_PER_ROUND,
  NOPE_BLOCK_THRESHOLD,
  NOPE_LIMIT,
} from "../../lib/config";

export const Route = createFileRoute("/vote/how-it-works")({ component: HowVotingWorksPage });

function HowVotingWorksPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">How voting works</h1>
        <p className="text-sm text-zinc-400">
          Everyone gets a points budget each round and spreads it over backlog games; the
          highest-backed eligible game is what the group plays next.
        </p>
      </header>

      <ul className="list-disc space-y-2.5 pl-5 text-sm text-zinc-300 marker:text-zinc-500">
        <li>
          {`You get ${BUDGET_PER_ROUND} points per round; spread them across backlog games and change them any time while voting is open.`}
        </li>
        <li>
          Voting is always open while a game is being played — one round runs until the admin
          picks.
        </li>
        <li>
          When the group is ready, the admin closes the round and confirms the next game; the top
          eligible game is preselected, but any backlog game can be picked.
        </li>
        <li>
          {`Any member can "nope" a backlog game (up to ${NOPE_LIMIT} active); a game with ${NOPE_BLOCK_THRESHOLD} nopes is blocked from being picked.`}
        </li>
        <li>Tinder Mode likes are for discovery only — only points count as votes.</li>
      </ul>

      <div>
        <Link
          to="/vote"
          className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-violet-500 hover:text-violet-200"
        >
          Back to voting
        </Link>
      </div>
    </div>
  );
}
