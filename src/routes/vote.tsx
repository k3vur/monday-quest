import { createFileRoute, Link } from "@tanstack/react-router";
import { GamesGameCard } from "../components/GamesGameCard";
import { splitVotingTiers } from "../components/VotingOrder";
import { BUDGET_PER_ROUND } from "../lib/config";
import { getMe } from "../server/auth/fns";
import { getRound } from "../server/voting/fns";

export const Route = createFileRoute("/vote")({
  loader: async () => {
    const [round, me] = await Promise.all([
      getRound({ data: {} }),
      getMe({ data: {} }),
    ]);
    return { round, me };
  },
  component: VotePage,
});

function VotePage() {
  const { round, me } = Route.useLoaderData();
  const picking = round.round.status === "picking";
  const unspentPoints = round.round.unspentPoints;
  const cutoffMs = Date.parse(round.round.openedAt);
  const { fresh, older } = splitVotingTiers(round.ranked, cutoffMs);
  const topScore = round.ranked.reduce((max, game) => Math.max(max, game.score), 0);
  const nobodyVoted = round.ranked.length > 0 && round.ranked.every((game) => game.score === 0);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Vote</h1>
          <p className="text-sm text-zinc-400">
            Signed in as {me.name}. Cast points to pick the next game.
          </p>
          {!picking ? (
            <p className="text-sm text-zinc-400">
              {round.ranked.length > 0
                ? `You have ${unspentPoints} of ${BUDGET_PER_ROUND} points left to cast.`
                : "No backlog games are up for a vote yet."}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/swipe"
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-violet-500 hover:text-violet-200"
          >
            Swipe →
          </Link>
          <Link
            to="/backlog"
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-violet-500 hover:text-violet-200"
          >
            Scores
          </Link>
        </div>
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
              Nobody has voted yet — cast points on the games you want to play.
            </p>
          ) : null}

          {fresh.length > 0 ? (
            <section className="space-y-4">
              <div className="space-y-0.5">
                <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
                  Added this round
                </h2>
                <p className="text-sm text-zinc-400">Fresh additions — take a look.</p>
              </div>
              <GameGrid games={fresh} unspentPoints={unspentPoints} topScore={topScore} />
            </section>
          ) : null}

          {older.length > 0 ? (
            <section className="space-y-4">
              <div className="space-y-0.5">
                <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
                  {fresh.length > 0 ? "The older backlog" : "The backlog"}
                </h2>
                <p className="text-sm text-zinc-400">
                  {fresh.length > 0
                    ? "Sorted by their current score."
                    : "Nothing new lately — these are sorted by score."}
                </p>
              </div>
              <GameGrid games={older} unspentPoints={unspentPoints} topScore={topScore} />
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

interface GameGridProps {
  games: ReturnType<typeof splitVotingTiers>["fresh"];
  unspentPoints: number;
  topScore: number;
}

function GameGrid({ games, unspentPoints, topScore }: GameGridProps) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {games.map((game) => (
        <div key={game.id} className="relative">
          <GamesGameCard
            game={game}
            unspentPoints={unspentPoints}
            maxScore={topScore}
          />
          {game.blocked ? (
            <span className="absolute right-2 top-2 rounded-full border border-red-700 bg-red-950/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-300">
              Blocked
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}
