import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { splitVotingTiers } from "../../components/VotingOrder";
import { hasNoVotes } from "../../components/VoteEmptyState";
import { VotingGameRow } from "../../components/VotingGameRow";
import { VotingLovesCounter } from "../../components/VotingLovesCounter";
import { PageHeader } from "../../components/PageHeader";
import { roundQueryOptions } from "../../lib/queries";

export const Route = createFileRoute("/vote/")({
  loader: ({ context }) =>
    context.queryClient.query({
      ...roundQueryOptions,
      staleTime: "static",
    }),
  component: VotePage,
});

function VotePage() {
  const { data: round } = useSuspenseQuery(roundQueryOptions);
  const picking = round.round.status === "picking";
  const lovesLeft = round.round.lovesLeft;
  const cutoffMs = Date.parse(round.round.openedAt);
  const { fresh, older } = splitVotingTiers(round.ranked, cutoffMs);
  const topScore = round.ranked.reduce((max, game) => Math.max(max, game.score), 0);
  const nobodyVoted = hasNoVotes(round.ranked);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Vote"
        actions={
          <>
            <Link
              to="/swipe"
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-violet-500 hover:text-violet-200"
            >
              Tinder Mode →
            </Link>
            <Link
              to="/vote/how-it-works"
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-violet-500 hover:text-violet-200"
            >
              How voting works
            </Link>
          </>
        }
      />
      <header className="flex flex-wrap items-center justify-between gap-3">
        {!picking ? (
          round.ranked.length > 0 ? (
            <VotingLovesCounter lovesLeft={lovesLeft} variant="header" />
          ) : (
            <p className="text-sm text-zinc-400">No backlog games are up for a vote yet.</p>
          )
        ) : null}
      </header>

      {picking ? (
        <p className="rounded-xl border border-violet-700/60 bg-violet-500/10 px-4 py-3 text-sm text-violet-200">
          Voting is closed while the group picks the next game.{" "}
          <Link to="/" className="font-semibold underline-offset-2 hover:underline">
            See the final standings
          </Link>
          .
        </p>
      ) : round.ranked.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/60 p-6 text-center">
          <p className="text-sm font-semibold text-zinc-200">The backlog is empty.</p>
          <p className="mt-1 text-sm text-zinc-400">
            Add the first game so the group has something to vote on.
          </p>
          <Link
            to="/games/new"
            className="mt-4 inline-flex rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400"
          >
            Add the first game
          </Link>
        </div>
      ) : (
        <>
          {nobodyVoted ? (
            <p className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-sm text-zinc-400">
            Nobody has voted yet — mark the games you want to play.
            </p>
          ) : null}

          {fresh.length > 0 ? (
            <section className="space-y-4">
              <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
                Added this round
              </h2>
              <ul className="space-y-2">
                {fresh.map((game) => (
                  <VotingGameRow
                    key={game.id}
                    game={game}
                    lovesLeft={lovesLeft}
                    maxScore={topScore}
                  />
                ))}
              </ul>
            </section>
          ) : null}

          {older.length > 0 ? (
            <section className="space-y-4">
              <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
                {fresh.length > 0 ? "The older backlog" : "The backlog"}
              </h2>
              <ul className="space-y-2">
                {older.map((game) => (
                  <VotingGameRow
                    key={game.id}
                    game={game}
                    lovesLeft={lovesLeft}
                    maxScore={topScore}
                  />
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
