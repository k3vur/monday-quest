import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { GamesRawgAddForm } from "../../components/GamesRawgAddForm";
import { GamesRawgSearch } from "../../components/GamesRawgSearch";
import { createGame } from "../../server/games/fns";
import type { RawgGameResult } from "../../server/rawg/schemas";

export const Route = createFileRoute("/games/new")({ component: NewGamePage });

function NewGamePage() {
  const navigate = useNavigate();
  const [selected, setSelected] = useState<RawgGameResult | null>(null);

  return (
    <section className="mx-auto max-w-2xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Add a game</h1>
        <p className="text-sm text-zinc-400">
          Games are added through RAWG: search for a title and pick the match — its cover and
          screenshots are imported automatically. You can add an optional pitch.
        </p>
      </header>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
        <h2 className="mb-3 text-sm font-medium text-zinc-300">Find the game on RAWG</h2>
        <GamesRawgSearch onSelect={setSelected} selected={selected} />
      </div>

      {selected ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
          <GamesRawgAddForm
            result={selected}
            onClear={() => setSelected(null)}
            onSubmit={async (pitch) => {
              const created = await createGame({
                data: { title: selected.title, pitch, rawgId: selected.rawgId },
              });
              await navigate({ to: "/games/$id", params: { id: created.id } });
            }}
          />
        </div>
      ) : (
        <p className="text-sm text-zinc-500">
          Pick a match above — games can only be added through RAWG.
        </p>
      )}
    </section>
  );
}
