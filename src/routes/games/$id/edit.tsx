import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { GamesGameForm } from "../../../components/GamesGameForm";
import { MediaScreenshotSection } from "../../../components/MediaScreenshotSection";
import { getGame, updateGame } from "../../../server/games/fns";

export const Route = createFileRoute("/games/$id/edit")({
  loader: ({ params }) => getGame({ data: { id: params.id } }),
  component: EditGamePage,
});

function EditGamePage() {
  const game = Route.useLoaderData();
  const navigate = useNavigate();

  return (
    <section className="mx-auto max-w-2xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Edit game</h1>
        <p className="text-sm text-zinc-400">Anyone in the group can edit game details.</p>
      </header>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
        <GamesGameForm
          initialValues={{
            title: game.title,
            platform: game.platform,
            minPlayers: game.minPlayers,
            maxPlayers: game.maxPlayers,
            pitch: game.pitch,
            trailer: game.trailerYoutubeId ?? "",
          }}
          submitLabel="Save changes"
          pendingLabel="Saving..."
          onSubmit={async (payload) => {
            await updateGame({ data: { id: game.id, ...payload } });
            await navigate({ to: "/games/$id", params: { id: game.id } });
          }}
        />
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
        <MediaScreenshotSection gameId={game.id} editable />
      </div>
    </section>
  );
}
