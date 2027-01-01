import { createFileRoute, Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { GamesDeleteGameButton } from "../../../components/GamesDeleteGameButton";
import { GamesPitchSection } from "../../../components/GamesPitchSection";
import { GamesStatusBadge } from "../../../components/GamesStatusBadge";
import { MediaListScreenshots } from "../../../components/MediaListScreenshots";
import { MediaTrailerEmbed } from "../../../components/MediaTrailerEmbed";
import { rawgGameUrl } from "../../../lib/rawg";
import { LOVE_LIMIT } from "../../../lib/config";
import { gameQueryOptions, meQueryOptions } from "../../../lib/queries";
import { VotingVoteControls } from "../../../components/VotingVoteControls";
import { VotingNopeToggle } from "../../../components/VotingNopeToggle";
import { VotingBreakdownBadge } from "../../../components/VotingBreakdownBadge";
import { VotingScoreBar } from "../../../components/VotingScoreBar";

export const Route = createFileRoute("/games/$id/")({
  loader: async ({ params, context }) => {
    await Promise.all([
      context.queryClient.query({ ...gameQueryOptions(params.id), staleTime: "static" }),
      context.queryClient.query({ ...meQueryOptions, staleTime: "static" }),
    ]);
  },
  component: GameDetailPage,
});

function formatDate(iso: string): string {
  return iso.slice(0, 10);
}

function GameDetailPage() {
  const { id } = Route.useParams();
  const { data: game } = useSuspenseQuery(gameQueryOptions(id));
  const { data: me } = useSuspenseQuery(meQueryOptions);
  const isBacklog = game.status === "backlog";

  return (
    <div className="space-y-6">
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

      <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">{game.title}</h1>
          <GamesStatusBadge status={game.status} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-zinc-400">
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
          {game.rawgSlug ? (
            <>
              <span aria-hidden="true">·</span>
              <a
                href={rawgGameUrl(game.rawgSlug)}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-violet-300 transition-colors hover:text-violet-200"
              >
                Details on RAWG ↗
              </a>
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
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                <span>
                  {game.score} {game.score === 1 ? "point" : "points"} from the group
                </span>
                <VotingBreakdownBadge loves={game.loves} oks={game.oks} heat={game.heat} />
                <span>{me.lovesLeft} of {LOVE_LIMIT} loves left</span>
              </p>
            </div>
            <VotingNopeToggle gameId={game.id} myFlag={game.myFlag} flagCount={game.flagCount} />
          </div>
          <VotingScoreBar
            score={game.score}
            maxScore={Math.max(game.score, 1)}
            blocked={game.blocked}
          />
          <VotingVoteControls
            gameId={game.id}
            myVote={game.myVote}
            lovesLeft={me.lovesLeft}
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

      {isBacklog && game.voters.length === 0 ? (
        <p className="text-sm text-zinc-500">Nobody has voted here yet.</p>
      ) : null}

      {game.voters.length > 0 ? (
        <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
          <h2 className="text-sm font-semibold text-zinc-200">Who voted</h2>
          <ul className="mt-3 space-y-1.5">
            {game.voters.map((voter) => (
              <li key={voter.userId} className="flex items-center justify-between gap-3 text-sm">
                <span className="text-zinc-300">{voter.name}</span>
                <span className="font-semibold text-violet-300">
                  {voter.level === "love" ? "♥" : "like"}
                </span>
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
