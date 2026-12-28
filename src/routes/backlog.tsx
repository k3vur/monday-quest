import { createFileRoute, Link } from "@tanstack/react-router";
import { formatAddedDate, scoreRanks } from "../components/BacklogSorting";
import { GamesGameCard } from "../components/GamesGameCard";
import { splitVotingTiers } from "../components/VotingOrder";
import { BUDGET_PER_ROUND } from "../lib/config";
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
      unspentPoints: roundState.round.unspentPoints,
      picking: roundState.round.status === "picking",
      openedAt: roundState.round.openedAt,
      createdAtById,
    };
  },
  component: BacklogPage,
});

function BacklogPage() {
  const { ranked, unspentPoints, picking, openedAt, createdAtById } =
    Route.useLoaderData();
  const ranks = scoreRanks(ranked, createdAtById);
  const topScore = ranked.reduce((max, game) => Math.max(max, game.score), 0);
  const cutoffMs = Date.parse(openedAt);
  const { fresh, older } = splitVotingTiers(ranked, cutoffMs);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Scores</h1>
          <p className="text-sm text-zinc-400">
            {ranked.length === 0
              ? "No games in the backlog yet."
              : ranked.length === 1
                ? "1 game waiting for its turn."
                : `${ranked.length} games waiting for their turn.`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-400">
            Unspent points
            <span className="font-semibold tabular-nums text-violet-300">
              {unspentPoints} / {BUDGET_PER_ROUND}
            </span>
          </span>
          <Link
            to="/vote"
            className="rounded-lg bg-violet-500 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-violet-400"
          >
            Cast points
          </Link>
        </div>
      </header>

      {picking ? (
        <p className="rounded-xl border border-violet-700/60 bg-violet-500/10 px-4 py-3 text-sm text-violet-200">
          Voting is closed while the group picks the next game.
        </p>
      ) : null}

      {ranked.length === 0 ? (
        <section className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/40 p-10 text-center">
          <h2 className="text-lg font-semibold text-zinc-100">The backlog is empty</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-zinc-400">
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
              subtitle="Fresh additions — take a look."
              games={fresh}
              ranks={ranks}
              createdAtById={createdAtById}
              topScore={topScore}
            />
          ) : null}
          <ScoreSection
            title={fresh.length > 0 ? "The older backlog" : "The backlog"}
            subtitle={
              fresh.length > 0
                ? "Sorted by their current score."
                : "Nothing new lately — these are sorted by score."
            }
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
          Finished games →
        </Link>
      </p>
    </div>
  );
}

interface ScoreSectionProps {
  title: string;
  subtitle: string;
  games: ReturnType<typeof splitVotingTiers>["fresh"];
  ranks: Record<string, number>;
  createdAtById: Record<string, string>;
  topScore: number;
}

function ScoreSection({
  title,
  subtitle,
  games,
  ranks,
  createdAtById,
  topScore,
}: ScoreSectionProps) {
  if (games.length === 0) return null;
  return (
    <section className="space-y-4">
      <div className="space-y-0.5">
        <h2 className="text-lg font-semibold tracking-tight text-zinc-100">{title}</h2>
        <p className="text-sm text-zinc-400">{subtitle}</p>
      </div>
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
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
                unspentPoints={0}
                maxScore={topScore}
                readOnly
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}
