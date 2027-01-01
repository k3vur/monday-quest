import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useState } from "react";
import { AppWordmark } from "../components/AppWordmark";
import { DashboardLifecyclePanel } from "../components/DashboardLifecyclePanel";
import { DashboardPickPendingBanner } from "../components/DashboardPickPendingBanner";
import { DashboardPlayingCard } from "../components/DashboardPlayingCard";
import { DashboardStandingsPreview } from "../components/DashboardStandingsPreview";
import { DashboardVoteCta } from "../components/DashboardVoteCta";
import { NextPickPanel } from "../components/NextPickPanel";
import { NextStandingsList } from "../components/NextStandingsList";
import { PageHeader } from "../components/PageHeader";
import { gamesQueryOptions, meQueryOptions, roundQueryOptions } from "../lib/queries";

export const Route = createFileRoute("/")({
  loader: async ({ context }) => {
    await Promise.all([
      context.queryClient.query({ ...roundQueryOptions, staleTime: "static" }),
      context.queryClient.query({ ...gamesQueryOptions, staleTime: "static" }),
      context.queryClient.query({ ...meQueryOptions, staleTime: "static" }),
    ]);
  },
  component: DashboardPage,
});

function DashboardPage() {
  const { data: round } = useSuspenseQuery(roundQueryOptions);
  const { data: games } = useSuspenseQuery(gamesQueryOptions);
  const { data: me } = useSuspenseQuery(meQueryOptions);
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
        title={<AppWordmark />}
        actions={
          <>
            <Link
              to="/games/new"
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-violet-500 hover:text-violet-200"
            >
              + Add game
            </Link>
            <Link
              to="/vote"
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-300 transition-colors hover:border-violet-500 hover:text-violet-200"
            >
              Vote
            </Link>
          </>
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
