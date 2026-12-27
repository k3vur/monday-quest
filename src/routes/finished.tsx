import { createFileRoute, Link } from "@tanstack/react-router";
import {
  computeFinishedStats,
  computePlayingDays,
  formatAverageRating,
  formatDaysCount,
  formatPlayedRange,
  formatPlayingDays,
} from "../components/FinishedStats";
import { GamesRatingControl } from "../components/GamesRatingControl";
import { getGame, listGames } from "../server/games/fns";

export const Route = createFileRoute("/finished")({
  loader: async () => {
    const summaries = await listGames({ data: { status: "finished" } });
    const games = await Promise.all(
      summaries.map((game) => getGame({ data: { id: game.id } })),
    );
    return { games };
  },
  component: FinishedPage,
});

interface FinishedStatCardProps {
  label: string;
  value: string;
  hint?: string;
}

function FinishedStatCard({ label, value, hint }: FinishedStatCardProps) {
  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-zinc-100">
        {value}
      </p>
      {hint ? <p className="mt-0.5 text-xs text-zinc-400">{hint}</p> : null}
    </div>
  );
}

function FinishedPage() {
  const { games } = Route.useLoaderData();
  const stats = computeFinishedStats(
    games.map((game) => ({
      startedAt: game.startedAt,
      finishedAt: game.finishedAt,
      ratingAverage: game.ratings.average,
      ratingCount: game.ratings.count,
    })),
  );

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Finished</h1>
        <p className="text-sm text-zinc-400">
          Every game the group has finished, with dates played and ratings.
        </p>
      </header>

      {games.length === 0 ? (
        <section className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/40 p-10 text-center">
          <h2 className="text-lg font-semibold text-zinc-100">Nothing finished yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-zinc-400">
            When the game you are playing wraps up, it lands here with its dates and ratings.
          </p>
          <Link
            to="/"
            className="mt-5 inline-flex rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-violet-500 hover:text-violet-200"
          >
            Go to the dashboard
          </Link>
        </section>
      ) : (
        <>
          <section className="grid gap-3 sm:grid-cols-3" aria-label="Finished stats">
            <FinishedStatCard label="Games finished" value={String(stats.finishedCount)} />
            <FinishedStatCard
              label="Average rating"
              value={
                stats.averageRating === null
                  ? "—"
                  : `${formatAverageRating(stats.averageRating)} ★`
              }
              hint={
                stats.ratingCount === 0
                  ? "No ratings yet"
                  : `across ${stats.ratingCount} ${stats.ratingCount === 1 ? "rating" : "ratings"}`
              }
            />
            <FinishedStatCard
              label="Total playing days"
              value={formatDaysCount(stats.playingDays)}
              hint={formatPlayingDays(stats.playingDays, stats.playingDaysGames)}
            />
          </section>

          <ul className="space-y-3">
            {games.map((game) => {
              const days = computePlayingDays(game.startedAt, game.finishedAt);
              return (
                <li
                  key={game.id}
                  className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5"
                >
                  <div className="flex gap-4">
                    {game.coverThumb ? (
                      <Link
                        to="/games/$id"
                        params={{ id: game.id }}
                        className="hidden w-32 shrink-0 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-800/60 sm:block"
                      >
                        <img
                          src={game.coverThumb}
                          alt={game.title}
                          loading="lazy"
                          className="aspect-video h-full w-full object-cover"
                        />
                      </Link>
                    ) : null}
                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div className="space-y-1">
                        <h2 className="text-base font-semibold leading-snug text-zinc-100">
                          <Link
                            to="/games/$id"
                            params={{ id: game.id }}
                            className="transition-colors hover:text-violet-300"
                          >
                            {game.title}
                          </Link>
                        </h2>
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400">
                          <span>{game.platform || "Platform TBD"}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatPlayedRange(game.startedAt, game.finishedAt)}</span>
                          {days !== null ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{formatDaysCount(days)} played</span>
                            </>
                          ) : null}
                        </p>
                      </div>
                      <GamesRatingControl
                        gameId={game.id}
                        mine={game.ratings.mine}
                        average={game.ratings.average}
                        count={game.ratings.count}
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
