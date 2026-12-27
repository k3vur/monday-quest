import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { GamesGameForm } from "../../components/GamesGameForm";
import { GamesRawgSearch } from "../../components/GamesRawgSearch";
import { createGame } from "../../server/games/fns";
import type { RawgGameResult } from "../../server/rawg/schemas";

export const Route = createFileRoute("/games/new")({ component: NewGamePage });

function NewGamePage() {
  const navigate = useNavigate();
  const [selected, setSelected] = useState<RawgGameResult | null>(null);
  const [title, setTitle] = useState("");
  const [platform, setPlatform] = useState("");

  function handleSelect(result: RawgGameResult) {
    setSelected(result);
    setTitle(result.title);
    if (platform.trim() === "") {
      setPlatform(result.platforms[0] ?? "");
    }
  }

  function handleClear() {
    setSelected(null);
    setTitle("");
    setPlatform("");
  }

  return (
    <section className="mx-auto max-w-2xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Add a game</h1>
        <p className="text-sm text-zinc-400">
          Anybody in the group can add games. You can attach screenshots after saving.
        </p>
      </header>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
        <h2 className="mb-3 text-sm font-medium text-zinc-300">
          Find it on RAWG to autofill details, or add manually below
        </h2>
        <GamesRawgSearch onSelect={handleSelect} selected={selected} />
        {selected ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-violet-900/60 bg-violet-950/30 px-3 py-2">
            <p className="text-xs text-violet-200">
              Importing {selected.screenshotUrls.length}{" "}
              {selected.screenshotUrls.length === 1 ? "screenshot" : "screenshots"} from RAWG — you
              can still edit everything.
            </p>
            <button
              type="button"
              onClick={handleClear}
              className="text-xs font-medium text-violet-300 underline-offset-2 hover:underline"
            >
              Clear selection
            </button>
          </div>
        ) : null}
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
        <GamesGameForm
          submitLabel="Add to backlog"
          pendingLabel="Adding..."
          titleValue={title}
          onTitleChange={setTitle}
          platformValue={platform}
          onPlatformChange={setPlatform}
          initialValues={{
            rawgId: selected?.rawgId ?? null,
            screenshotUrls: selected?.screenshotUrls ?? [],
          }}
          onSubmit={async (payload) => {
            const result = await createGame({ data: payload });
            await navigate({ to: "/games/$id", params: { id: result.id } });
          }}
        />
      </div>
    </section>
  );
}
