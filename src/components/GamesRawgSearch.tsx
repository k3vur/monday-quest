import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { JUICE } from "./juice/timing";
import { searchGamesExternal } from "../server/rawg/fns";
import type { RawgGameResult } from "../server/rawg/schemas";
import { clientErrorMessage } from "../lib/errors";
import type { GameStatus } from "../lib/types";
import { duplicateGameReason } from "./GamesDuplicateStatus";

export interface GamesRawgSearchProps {
  onSelect: (result: RawgGameResult) => void;
  selected: RawgGameResult | null;
  resultsHidden?: boolean;
  onQueryChange?: (query: string) => void;
  // rawgId → status of games already in the group library; matching results
  // are shown as unaddable duplicates.
  existingByRawgId?: ReadonlyMap<number, GameStatus>;
}

const INPUT_CLASS =
  "w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-violet-500 focus:outline-none";

function isNotConfigured(message: string): boolean {
  return message.includes("RAWG_API_KEY") || message.toLowerCase().includes("not configured");
}

export function GamesRawgSearch({
  onSelect,
  selected,
  resultsHidden = false,
  onQueryChange,
  existingByRawgId,
}: GamesRawgSearchProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<RawgGameResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);
  const requestSeq = useRef(0);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      requestSeq.current += 1;
      setResults([]);
      setError(null);
      setLoading(false);
      setSearched(false);
      return;
    }
    const timer = setTimeout(() => {
      const seq = ++requestSeq.current;
      setLoading(true);
      setError(null);
      searchGamesExternal({ data: { query: trimmed } })
        .then((found) => {
          if (seq !== requestSeq.current) return;
          setResults(found);
          setSearched(true);
        })
        .catch((err: unknown) => {
          if (seq !== requestSeq.current) return;
          setResults([]);
          setError(clientErrorMessage(err, "Could not search RAWG."));
          setSearched(true);
        })
        .finally(() => {
          if (seq === requestSeq.current) setLoading(false);
        });
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <div className="space-y-3">
      <input
        type="search"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          onQueryChange?.(event.target.value);
        }}
        placeholder="Search RAWG (e.g. Hades)"
        aria-label="Search RAWG"
        className={INPUT_CLASS}
      />

      {resultsHidden ? null : (
        <>
          {query.trim().length < 2 ? (
            <p className="text-sm text-zinc-500">
              Type at least 2 characters to search RAWG — games can only be added through RAWG.
            </p>
          ) : null}

          {loading ? <p className="text-sm text-zinc-500">Searching RAWG...</p> : null}

          {error ? (
            isNotConfigured(error) ? (
              <p className="rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-sm text-amber-200">
                RAWG search is disabled — ask your admin to set RAWG_API_KEY. Games can only be
                added through RAWG.
              </p>
            ) : (
              <p
                role="alert"
                className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300"
              >
                {error}
              </p>
            )
          ) : null}

          {!loading && !error && searched && results.length === 0 ? (
            <p className="text-sm text-zinc-500">No games found. Try a different search.</p>
          ) : null}

          {results.length > 0 ? (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {results.map((result) => {
                const isSelected = selected !== null && selected.rawgId === result.rawgId;
                const duplicateStatus = existingByRawgId?.get(result.rawgId) ?? null;
                return (
                  <li key={result.rawgId}>
                    <motion.button whileTap={{ scale: JUICE.pressScale }}
                      type="button"
                      onClick={() => onSelect(result)}
                      disabled={duplicateStatus !== null}
                      aria-pressed={isSelected}
                      title={duplicateStatus !== null ? duplicateGameReason(duplicateStatus) : undefined}
                      className={`flex w-full items-center gap-3 rounded-lg border p-2 text-left transition-colors ${
                        isSelected
                          ? "border-violet-500 bg-violet-500/10"
                          : duplicateStatus !== null
                            ? "cursor-not-allowed border-zinc-800 bg-zinc-900/60 opacity-60"
                            : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-600"
                      }`}
                    >
                      {result.coverUrl ? (
                        <img
                          src={result.coverUrl}
                          alt=""
                          loading="lazy"
                          className="h-16 w-12 shrink-0 rounded bg-zinc-800 object-cover"
                        />
                      ) : (
                        <div className="flex h-16 w-12 shrink-0 items-center justify-center rounded bg-zinc-800 text-xs text-zinc-600">
                          N/A
                        </div>
                      )}
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-zinc-100">
                          {result.title}
                        </span>
                        <span className="block truncate text-xs text-zinc-500">
                          {result.released ? `${result.released.slice(0, 4)} · ` : ""}
                          {result.platforms.join(", ") || "No platform info"}
                        </span>
                        {duplicateStatus !== null ? (
                          <span
                            role="note"
                            className="mt-0.5 block truncate text-xs font-medium text-amber-200"
                          >
                            {duplicateGameReason(duplicateStatus)} — not addable
                          </span>
                        ) : null}
                      </span>
                    </motion.button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}
