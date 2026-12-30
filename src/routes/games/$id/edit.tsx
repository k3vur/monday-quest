import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { GamesGameForm } from "../../../components/GamesGameForm";
import { MediaScreenshotSection } from "../../../components/MediaScreenshotSection";
import { useUpdateGame } from "../../../lib/mutations";
import { gameQueryOptions } from "../../../lib/queries";

export const Route = createFileRoute("/games/$id/edit")({
  loader: ({ params, context }) =>
    context.queryClient.query({ ...gameQueryOptions(params.id), staleTime: "static" }),
  component: EditGamePage,
});

function EditGamePage() {
  const { id } = Route.useParams();
  const { data: game } = useSuspenseQuery(gameQueryOptions(id));
  const navigate = useNavigate();
  const updateGameMutation = useUpdateGame();

  return (
    <section className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Edit game</h1>
        <p className="text-sm text-zinc-400">Anyone in the group can edit game details.</p>
      </header>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
        <GamesGameForm
          initialValues={{
            title: game.title,
            pitch: game.pitch,
            trailer: game.trailerYoutubeId ?? "",
          }}
          submitLabel="Save changes"
          pendingLabel="Saving..."
          onSubmit={async (payload) => {
            await updateGameMutation.mutateAsync({ id: game.id, ...payload });
            await navigate({ to: "/games/$id", params: { id: game.id } });
          }}
        />
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
        <MediaScreenshotSection gameId={game.id} editable />
      </div>
    </section>
  );
}
