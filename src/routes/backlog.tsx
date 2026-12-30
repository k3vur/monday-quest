import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { scoreRanks } from "../components/BacklogSorting";
import { GamesGameCardCompact } from "../components/GamesGameCardCompact";
import { splitVotingTiers } from "../components/VotingOrder";
import { VotingLovesCounter } from "../components/VotingLovesCounter";
import { PageHeader } from "../components/PageHeader";
import { roundQueryOptions } from "../lib/queries";

export const Route = createFileRoute("/backlog")({
  loader: ({ context }) =>
    context.queryClient.query({ ...roundQueryOptions, staleTime: "static" }),
  component: BacklogPage,
});

function BacklogPage() {
  const { data: roundState } = useSuspenseQuery(roundQueryOptions);
  const [search, setSearch] = useState("");
  const ranked = roundState.ranked;
  const lovesLeft = roundState.round.lovesLeft;
  const picking = roundState.round.status === "picking";
  const openedAt = roundState.round.openedAt;
  const createdAtById: Record<string, string> = {};
  for (const game of ranked) {
    createdAtById[game.id] = game.createdAt;
  }
  const ranks = scoreRanks(ranked, createdAtById);
  const cutoffMs = Date.parse(openedAt);
  const { fresh, older } = splitVotingTiers(ranked, cutoffMs);

  // Client-side search filter
  const query = search.trim().toLowerCase();
  const filtered = query
    ? ranked.filter((g) => g.title.toLowerCase().includes(query))
    : ranked;
  const filteredFresh = query
    ? fresh.filter((g) => g.title.toLowerCase().includes(query))
    : fresh;
  const filteredOlder = query
    ? older.filter((g) => g.title.toLowerCase().includes(query))
    : older;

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
          {/* Search input */}
          <div className="relative">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search games..."
              className="w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-base text-zinc-100 placeholder:text-zinc-600 focus:border-violet-500 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-zinc-500 hover:text-zinc-300"
                aria-label="Clear search"
              >
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-4 w-4">
                  <path d="m4 4 8 8M12 4l-8 8" strokeLinecap="round" />
                </svg>
              </button>
            )}
          </div>

          {filtered.length === 0 && query ? (
            <p className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-6 text-center text-sm text-zinc-400">
              No games match &ldquo;{search}&rdquo;
            </p>
          ) : (
            <>
              {filteredFresh.length > 0 ? (
                <ScoreSection
                  title="Added this round"
                  games={filteredFresh}
                  ranks={ranks}
                />
              ) : null}
              {filteredOlder.length > 0 ? (
                <ScoreSection
                  title={filteredFresh.length > 0 ? "The older backlog" : "The backlog"}
                  games={filteredOlder}
                  ranks={ranks}
                />
              ) : null}
            </>
          )}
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
}

function ScoreSection({
  title,
  games,
  ranks,
}: ScoreSectionProps) {
  if (games.length === 0) return null;
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-semibold tracking-tight text-zinc-100">{title}</h2>
      <div className="grid grid-cols-2 gap-3">
        {games.map((game) => (
          <GamesGameCardCompact
            key={game.id}
            game={game}
            rank={ranks[game.id]}
            showStatus={false}
          />
        ))}
      </div>
    </section>
  );
}
