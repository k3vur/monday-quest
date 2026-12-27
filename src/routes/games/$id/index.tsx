import { createFileRoute, Link } from "@tanstack/react-router";
import { GamesDeleteGameButton } from "../../../components/GamesDeleteGameButton";
import { GamesLifecycleActions } from "../../../components/GamesLifecycleActions";
import { GamesPitchSection } from "../../../components/GamesPitchSection";
import { GamesPlayersLabel, formatPlayers } from "../../../components/GamesPlayersLabel";
import { GamesRatingControl } from "../../../components/GamesRatingControl";
import { GamesStatusBadge } from "../../../components/GamesStatusBadge";
import { MediaListScreenshots } from "../../../components/MediaListScreenshots";
import { MediaTrailerEmbed } from "../../../components/MediaTrailerEmbed";
import { VotingCastStepper } from "../../../components/VotingCastStepper";
import { VotingNopeToggle } from "../../../components/VotingNopeToggle";
import { VotingScoreBar } from "../../../components/VotingScoreBar";
import { getMe } from "../../../server/auth/fns";
import { getGame } from "../../../server/games/fns";

export const Route = createFileRoute("/games/$id/")({
  loader: async ({ params }) => {
    const [game, me] = await Promise.all([
      getGame({ data: { id: params.id } }),
      getMe(),
    ]);
    return { game, me };
  },
  component: GameDetailPage,
});

function formatDate(iso: string): string {
  return iso.slice(0, 10);
}

function GameDetailPage() {
  const { game, me } = Route.useLoaderData();
  const players = formatPlayers(game.minPlayers, game.maxPlayers);
  const isBacklog = game.status === "backlog";

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to="/backlog" className="text-sm text-zinc-400 transition-colors hover:text-violet-300">
          ← Backlog
        </Link>
        <div className="flex items-center gap-2">
          <Link
            to="/games/$id/edit"
            params={{ id: game.id }}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition-colors hover:border-violet-500 hover:text-violet-200"
          >
            Edit
          </Link>
          {me.isAdmin ? <GamesDeleteGameButton gameId={game.id} title={game.title} /> : null}
        </div>
      </div>

      <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">{game.title}</h1>
          <GamesStatusBadge status={game.status} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-400">
          <span>{game.platform || "Platform TBD"}</span>
          {players ? (
            <>
              <span aria-hidden="true">·</span>
              <GamesPlayersLabel minPlayers={game.minPlayers} maxPlayers={game.maxPlayers} />
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <span>
            Added by {game.createdBy} on {formatDate(game.createdAt)}
          </span>
          {game.startedAt ? (
            <>
              <span aria-hidden="true">·</span>
              <span>Started {formatDate(game.startedAt)}</span>
            </>
          ) : null}
          {game.finishedAt ? (
            <>
              <span aria-hidden="true">·</span>
              <span>Finished {formatDate(game.finishedAt)}</span>
            </>
          ) : null}
        </div>
      </section>

      {game.trailerYoutubeId ? (
        <section>
          <MediaTrailerEmbed youtubeId={game.trailerYoutubeId} />
        </section>
      ) : null}

      {isBacklog ? (
        <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-zinc-200">Vote for this game</h2>
              <p className="text-xs text-zinc-500">
                {game.score} {game.score === 1 ? "point" : "points"} from the group ·{" "}
                {me.unspentPoints} left in your budget
              </p>
            </div>
            <VotingNopeToggle gameId={game.id} myFlag={game.myFlag} flagCount={game.flagCount} />
          </div>
          <VotingScoreBar
            score={game.score}
            maxScore={Math.max(game.score, 1)}
            blocked={game.blocked}
          />
          <VotingCastStepper
            gameId={game.id}
            myPoints={game.myPoints}
            unspentPoints={me.unspentPoints}
          />
        </section>
      ) : null}

      {game.flaggers.length > 0 ? (
        <section className="rounded-xl border border-red-900/60 bg-red-950/30 p-4">
          <p className="flex flex-wrap items-center gap-2 text-sm text-red-200">
            <span>
              <span className="font-semibold">Noped by</span> {game.flaggers.join(", ")}
            </span>
            {game.blocked ? (
              <span className="rounded-full bg-red-500/20 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-red-300">
                blocked
              </span>
            ) : null}
          </p>
        </section>
      ) : null}

      <GamesLifecycleActions gameId={game.id} status={game.status} />

      {game.status === "finished" ? (
        <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
          <GamesRatingControl
            gameId={game.id}
            mine={game.ratings.mine}
            average={game.ratings.average}
            count={game.ratings.count}
          />
        </section>
      ) : null}

      {isBacklog && game.casters.length === 0 ? (
        <p className="text-sm text-zinc-500">Nobody has cast points here yet.</p>
      ) : null}

      {game.casters.length > 0 ? (
        <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
          <h2 className="text-sm font-semibold text-zinc-200">Who cast points here</h2>
          <ul className="mt-3 space-y-1.5">
            {game.casters.map((caster) => (
              <li key={caster.userId} className="flex items-center justify-between gap-3 text-sm">
                <span className="text-zinc-300">{caster.name}</span>
                <span className="font-semibold tabular-nums text-violet-300">{caster.points}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <GamesPitchSection game={game} me={me} />

      {game.screenshotCount > 0 ? (
        <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-5">
          <h2 className="text-sm font-semibold text-zinc-200">Screenshots</h2>
          <MediaListScreenshots gameId={game.id} />
        </section>
      ) : null}
    </div>
  );
}
