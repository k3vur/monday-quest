import { createFileRoute, Link } from "@tanstack/react-router";
import { BUDGET_PER_ROUND } from "../lib/config";
import { DashboardBetweenGamesBanner } from "../components/DashboardBetweenGamesBanner";
import { DashboardChosenCard } from "../components/DashboardChosenCard";
import { DashboardPickPendingBanner } from "../components/DashboardPickPendingBanner";
import { DashboardPlayingCard } from "../components/DashboardPlayingCard";
import { GamesGameCard } from "../components/GamesGameCard";
import { NextPickNowButton } from "../components/NextPickNowButton";
import { NextPickPanel } from "../components/NextPickPanel";
import { NextStandingsList } from "../components/NextStandingsList";
import { getMe } from "../server/auth/fns";
import { listGames } from "../server/games/fns";
import { getRound } from "../server/voting/fns";

export const Route = createFileRoute("/")({
  loader: async () => {
    const [round, games, me] = await Promise.all([
      getRound({ data: {} }),
      listGames({ data: {} }),
      getMe({ data: {} }),
    ]);
    return { round, games, me };
  },
  component: VotePage,
});

function VotePage() {
  const { round, games, me } = Route.useLoaderData();
  const playing = games.find((game) => game.status === "playing") ?? null;
  const chosen = games.find((game) => game.status === "chosen") ?? null;
  const gamesById = new Map(games.map((game) => [game.id, game]));
  const picking = round.round.status === "picking";
  const idle = !playing && !chosen && !picking;
  const standings = round.round.standings ?? [];
  const ranked = round.ranked;
  const unspentPoints = round.round.unspentPoints;
  const topScore = ranked.reduce((max, game) => Math.max(max, game.score), 0);
  const nobodyVoted = ranked.length > 0 && ranked.every((game) => game.score === 0);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Vote</h1>
          <p className="text-sm text-zinc-400">
            Signed in as {me.name}. Cast points to pick the next game.
          </p>
          <p className="text-sm text-zinc-400">
            {picking ? (
              "Voting is closed — waiting for the admin to confirm the next game."
            ) : playing ? (
              <>
                Closes when we finish{" "}
                <span className="font-semibold text-zinc-200">{playing.title}</span>.
              </>
            ) : (
              "We're between games — points count toward the next pick."
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/swipe"
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-violet-500 hover:text-violet-200"
          >
            Swipe →
          </Link>
          {!picking && me.isAdmin ? <NextPickNowButton /> : null}
        </div>
      </header>

      {playing ? <DashboardPlayingCard game={playing} /> : null}
      {chosen ? <DashboardChosenCard game={chosen} /> : null}
      {picking ? <DashboardPickPendingBanner isAdmin={me.isAdmin} /> : null}
      {idle ? <DashboardBetweenGamesBanner /> : null}

      {picking ? (
        <div className="space-y-5">
          <NextStandingsList standings={standings} gamesById={gamesById} />
          {me.isAdmin ? (
            <NextPickPanel standings={standings} backlog={ranked} />
          ) : (
            <p className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-sm text-zinc-400">
              The admin will confirm the next game. It will show up on the dashboard as soon as it
              is picked.
            </p>
          )}
        </div>
      ) : (
        <section className="space-y-4">
          <div className="space-y-0.5">
            <h2 className="text-lg font-semibold tracking-tight text-zinc-100">The vote</h2>
            <p className="text-sm text-zinc-400">
              {ranked.length > 0
                ? `You have ${unspentPoints} of ${BUDGET_PER_ROUND} points left to cast.`
                : "No backlog games are up for a vote yet."}
            </p>
          </div>

          {ranked.length === 0 ? (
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
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {ranked.map((game) => (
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
            </>
          )}
        </section>
      )}
    </div>
  );
}
