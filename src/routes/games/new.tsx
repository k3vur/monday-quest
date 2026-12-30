import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { GamesRawgAddForm } from "../../components/GamesRawgAddForm";
import { GamesRawgSearch } from "../../components/GamesRawgSearch";
import { duplicateGameReason } from "../../components/GamesDuplicateStatus";
import { useCreateGame } from "../../lib/mutations";
import { listRawgGames } from "../../server/games/fns";
import type { RawgGameResult } from "../../server/rawg/schemas";
import type { GameStatus } from "../../lib/types";

export const Route = createFileRoute("/games/new")({ component: NewGamePage });

function NewGamePage() {
  const navigate = useNavigate();
  const createGameMutation = useCreateGame();
  const [selected, setSelected] = useState<RawgGameResult | null>(null);
  const [existingByRawgId, setExistingByRawgId] = useState<Map<number, GameStatus>>(
    () => new Map(),
  );

  useEffect(() => {
    let cancelled = false;
    listRawgGames({ data: {} })
      .then((entries) => {
        if (cancelled) return;
        setExistingByRawgId(new Map(entries.map((entry) => [entry.rawgId, entry.status])));
      })
      .catch(() => {
        // Without the index the search list still works; the server rejects
        // duplicates when the game is saved.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedStatus = selected !== null ? existingByRawgId.get(selected.rawgId) : undefined;

  return (
    <section className="space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Add a game</h1>
        <p className="text-sm text-zinc-400">
          Games are added through RAWG: search for a title and pick the match — its cover and
          screenshots are imported automatically. You can add an optional pitch and YouTube trailer.
        </p>
      </header>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
        <h2 className="mb-3 text-sm font-medium text-zinc-300">Find the game on RAWG</h2>
        <GamesRawgSearch
          onSelect={setSelected}
          selected={selected}
          resultsHidden={selected !== null}
          onQueryChange={() => setSelected(null)}
          existingByRawgId={existingByRawgId}
        />
        {selected ? (
          <div className="mt-4 border-t border-zinc-800 pt-4">
            <GamesRawgAddForm
              key={selected.rawgId}
              result={selected}
              onChangeSelection={() => setSelected(null)}
              duplicateReason={
                selectedStatus !== undefined ? duplicateGameReason(selectedStatus) : null
              }
              onSubmit={async ({ pitch, trailer }) => {
                const created = await createGameMutation.mutateAsync({
                  title: selected.title,
                  pitch,
                  trailer,
                  rawgId: selected.rawgId,
                  rawgSlug: selected.slug,
                });
                await navigate({ to: "/games/$id", params: { id: created.id } });
              }}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
