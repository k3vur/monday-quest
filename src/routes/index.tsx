import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { DashboardLifecyclePanel } from "../components/DashboardLifecyclePanel";
import { DashboardPickPendingBanner } from "../components/DashboardPickPendingBanner";
import { DashboardPlayingCard } from "../components/DashboardPlayingCard";
import { DashboardStandingsPreview } from "../components/DashboardStandingsPreview";
import { DashboardVoteCta } from "../components/DashboardVoteCta";
import { NextPickPanel } from "../components/NextPickPanel";
import { NextStandingsList } from "../components/NextStandingsList";
import { PageHeader } from "../components/PageHeader";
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
  const [ggStampFor, setGgStampFor] = useState<string | null>(null);
  const [justPicked, setJustPicked] = useState(false);
  const playing = games.find((game) => game.status === "playing") ?? null;
  const gamesById = new Map(games.map((game) => [game.id, game]));
  const picking = round.round.status === "picking";
  const betweenGames = !playing && !picking;
  const standings = round.round.standings ?? [];
  const ranked = round.ranked;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        actions={
          <Link
            to="/games/new"
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-violet-500 hover:text-violet-200"
          >
            + Add game
          </Link>
        }
      />
      {playing ? (
        <DashboardPlayingCard
          game={playing}
          stamp={playing.id === ggStampFor ? "GG!" : null}
          animateIn={justPicked}
        />
      ) : null}
      {picking ? <DashboardPickPendingBanner isAdmin={me.isAdmin} /> : null}
      <DashboardLifecyclePanel
        isAdmin={me.isAdmin}
        playing={playing !== null}
        picking={picking}
        onFinished={(gameId) => setGgStampFor(gameId)}
      />

      {picking ? (
        <div className="space-y-5">
          <NextStandingsList standings={standings} gamesById={gamesById} />
          {me.isAdmin ? (
            <NextPickPanel
              standings={standings}
              backlog={ranked}
              onAccepted={() => setJustPicked(true)}
            />
          ) : (
            <p className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-sm text-zinc-400">
              The admin will confirm the next game. It starts playing as soon as it is picked.
            </p>
          )}
        </div>
      ) : (
        <>
          <DashboardVoteCta
            lovesLeft={round.round.lovesLeft}
            prominent={betweenGames}
          />
          <DashboardStandingsPreview ranked={ranked} />
        </>
      )}
    </div>
  );
}
