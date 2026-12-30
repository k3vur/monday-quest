import { createFileRoute, Link } from "@tanstack/react-router";
import { formatAddedDate, scoreRanks } from "../components/BacklogSorting";
import { GamesGameCard } from "../components/GamesGameCard";
import { splitVotingTiers } from "../components/VotingOrder";
import { VotingLovesCounter } from "../components/VotingLovesCounter";
import { PageHeader } from "../components/PageHeader";
import { getRound } from "../server/voting/fns";

export const Route = createFileRoute("/backlog")({
  loader: async () => {
    const roundState = await getRound();
    const createdAtById: Record<string, string> = {};
    for (const game of roundState.ranked) {
      createdAtById[game.id] = game.createdAt;
    }
    return {
      ranked: roundState.ranked,
      lovesLeft: roundState.round.lovesLeft,
      picking: roundState.round.status === "picking",
      openedAt: roundState.round.openedAt,
      createdAtById,
    };
  },
  component: BacklogPage,
});

function BacklogPage() {
  const { ranked, lovesLeft, picking, openedAt, createdAtById } =
    Route.useLoaderData();
  const ranks = scoreRanks(ranked, createdAtById);
  const topScore = ranked.reduce((max, game) => Math.max(max, game.score), 0);
  const cutoffMs = Date.parse(openedAt);
  const { fresh, older } = splitVotingTiers(ranked, cutoffMs);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pile of Shame"
        actions={
          <>
            <VotingLovesCounter lovesLeft={lovesLeft} variant="chip" />
            <Link
              to="/vote"
              className="rounded-lg bg-violet-500 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-violet-400"
            >
              Vote
            </Link>
          </>
        }
      />

      {picking ? (
        <p className="rounded-xl border border-violet-700/60 bg-violet-500/10 px-4 py-3 text-sm text-violet-200">
          Voting is closed while the group picks the next game.
        </p>
      ) : null}

      {ranked.length === 0 ? (
        <section className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/40 p-10 text-center">
          <h2 className="text-lg font-semibold text-zinc-100">The backlog is empty</h2>
          <p className="mt-1 text-sm text-zinc-400">
            Anybody in the group can add games. Pitch the first one to get the vote rolling.
          </p>
          <Link
            to="/games/new"
            className="mt-5 inline-flex rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400"
          >
            Add the first game
          </Link>
        </section>
      ) : (
        <>
          {fresh.length > 0 ? (
            <ScoreSection
              title="Added this round"
              games={fresh}
              ranks={ranks}
              createdAtById={createdAtById}
              topScore={topScore}
            />
          ) : null}
          <ScoreSection
            title={fresh.length > 0 ? "The older backlog" : "The backlog"}
            games={older}
            ranks={ranks}
            createdAtById={createdAtById}
            topScore={topScore}
          />
        </>
      )}

      <p>
        <Link
          to="/finished"
          className="text-sm text-zinc-500 transition-colors hover:text-zinc-300"
        >
          Hall of Fame →
        </Link>
      </p>
    </div>
  );
}

interface ScoreSectionProps {
  title: string;
  games: ReturnType<typeof splitVotingTiers>["fresh"];
  ranks: Record<string, number>;
  createdAtById: Record<string, string>;
  topScore: number;
}

function ScoreSection({
  title,
  games,
  ranks,
  createdAtById,
  topScore,
}: ScoreSectionProps) {
  if (games.length === 0) return null;
  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold tracking-tight text-zinc-100">{title}</h2>
      <div className="space-y-4">
        {games.map((game) => {
          const added = formatAddedDate(createdAtById[game.id]);
          return (
            <div key={game.id} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 px-1 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">
                <span className="text-violet-400">#{ranks[game.id] ?? 0}</span>
                {added ? (
                  <span className="font-normal normal-case tracking-normal">
                    Added {added}
                  </span>
                ) : null}
              </div>
              <GamesGameCard
                game={game}
                maxScore={topScore}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}
