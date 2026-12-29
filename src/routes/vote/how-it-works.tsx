import { createFileRoute, Link } from "@tanstack/react-router";
import {
  HEAT_DIVISOR,
  LOVE_LIMIT,
  LOVE_WEIGHT,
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
          Mark each backlog game ok or love. The highest-backed eligible game is preselected when
          the admin picks — but the group can always decide otherwise.
        </p>
      </header>

      <ul className="list-disc space-y-2.5 pl-5 text-sm text-zinc-300 marker:text-zinc-500">
        <li>
          {`You get ${LOVE_LIMIT} loves per round, each worth ${LOVE_WEIGHT} points — they are the real signal. Pick the ${LOVE_LIMIT} games you most want to play.`}
        </li>
        <li>
          Ok votes are unlimited and worth 1 point each. They are the tie-breaker: a game everyone
          is fine with can beat a game only two people love.
        </li>
        <li>
          Votes change freely — add, swap or remove them any time until the admin closes the round.
        </li>
        <li>
          One round runs per playthrough and is always open while a game is being played. When the
          group is ready, the admin closes the round and confirms the next game; the top eligible
          game is preselected, but any backlog game can be picked.
        </li>
        <li>
          {`Any member can "nope" a backlog game (up to ${NOPE_LIMIT} active); a game with ${NOPE_BLOCK_THRESHOLD} nopes is blocked from being preselected — an admin can still override it deliberately.`}
        </li>
        <li>
          {`Heat: games that did well but didn't win keep ${HEAT_DIVISOR === 2 ? "half" : `1/${HEAT_DIVISOR}`} of their score as warmth ("+N past") and fade each round. It is the group's memory of past support.`}
        </li>
        <li>Tinder Mode likes are for discovery only — only ok and love votes count.</li>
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
