import { createFileRoute, Link } from "@tanstack/react-router";
import { DashboardChosenCard } from "../components/DashboardChosenCard";
import { DashboardPickPendingBanner } from "../components/DashboardPickPendingBanner";
import { DashboardPlayingCard } from "../components/DashboardPlayingCard";
import { DashboardStandingsPreview } from "../components/DashboardStandingsPreview";
import { DashboardVoteCta } from "../components/DashboardVoteCta";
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
  component: DashboardPage,
});

function DashboardPage() {
  const { round, games, me } = Route.useLoaderData();
  const playing = games.find((game) => game.status === "playing") ?? null;
  const chosen = games.find((game) => game.status === "chosen") ?? null;
  const gamesById = new Map(games.map((game) => [game.id, game]));
  const picking = round.round.status === "picking";
  const betweenGames = !playing && !chosen && !picking;
  const standings = round.round.standings ?? [];
  const ranked = round.ranked;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Dashboard</h1>
          <p className="text-sm text-zinc-400">
            {picking
              ? "Voting is closed — waiting for the admin to confirm the next game."
              : playing
                ? "A game is on — the vote for what's next is already running."
                : betweenGames
                  ? "No game is on right now."
                  : "The next game is picked and ready to go."}
          </p>
          <p className="text-sm text-zinc-500">Signed in as {me.name}.</p>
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

      {picking ? (
        <div className="space-y-5">
          <NextStandingsList standings={standings} gamesById={gamesById} />
          {me.isAdmin ? (
            <NextPickPanel standings={standings} backlog={ranked} />
          ) : (
            <p className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-sm text-zinc-400">
              The admin will confirm the next game. It will show up here as soon as it is picked.
            </p>
          )}
        </div>
      ) : (
        <>
          <DashboardVoteCta
            unspentPoints={round.round.unspentPoints}
            prominent={betweenGames}
          />
          <DashboardStandingsPreview ranked={ranked} />
        </>
      )}
    </div>
  );
}
