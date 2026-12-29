import { createFileRoute } from "@tanstack/react-router";
import { DashboardLifecyclePanel } from "../components/DashboardLifecyclePanel";
import { DashboardPickPendingBanner } from "../components/DashboardPickPendingBanner";
import { DashboardPlayingCard } from "../components/DashboardPlayingCard";
import { DashboardStandingsPreview } from "../components/DashboardStandingsPreview";
import { DashboardVoteCta } from "../components/DashboardVoteCta";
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
  const gamesById = new Map(games.map((game) => [game.id, game]));
  const picking = round.round.status === "picking";
  const betweenGames = !playing && !picking;
  const standings = round.round.standings ?? [];
  const ranked = round.ranked;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {playing ? <DashboardPlayingCard game={playing} /> : null}
      {picking ? <DashboardPickPendingBanner isAdmin={me.isAdmin} /> : null}
      <DashboardLifecyclePanel
        isAdmin={me.isAdmin}
        playing={playing !== null}
        picking={picking}
      />

      {picking ? (
        <div className="space-y-5">
          <NextStandingsList standings={standings} gamesById={gamesById} />
          {me.isAdmin ? (
            <NextPickPanel standings={standings} backlog={ranked} />
          ) : (
            <p className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-sm text-zinc-400">
              The admin will confirm the next game. It starts playing as soon as it is picked.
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
