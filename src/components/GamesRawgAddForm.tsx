import { useState } from "react";
import type { FormEvent } from "react";
import type { RawgGameResult } from "../server/rawg/schemas";
import { clientErrorMessage } from "../lib/errors";

export interface GamesRawgAddFormProps {
  result: RawgGameResult;
  onClear: () => void;
  onSubmit: (pitch: string) => Promise<void>;
}

const INPUT_CLASS =
  "w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-violet-500 focus:outline-none";
const LABEL_CLASS = "block space-y-1.5";
const LABEL_TEXT_CLASS = "text-sm font-medium text-zinc-300";

export function GamesRawgAddForm({ result, onClear, onSubmit }: GamesRawgAddFormProps) {
  const [pitch, setPitch] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);
    setPending(true);
    try {
      await onSubmit(pitch.trim());
      setPending(false);
    } catch (err) {
      setError(clientErrorMessage(err, "Could not add the game. Please try again."));
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-violet-900/60 bg-violet-950/30 px-3 py-2">
        <p className="text-xs text-violet-200">
          Adding “{result.title}” — its cover and screenshots are imported from RAWG when you
          save.
        </p>
        <button
          type="button"
          onClick={onClear}
          className="text-xs font-medium text-violet-300 underline-offset-2 hover:underline"
        >
          Clear selection
        </button>
      </div>

      <label className={LABEL_CLASS}>
        <span className={LABEL_TEXT_CLASS}>
          Pitch <span className="font-normal text-zinc-500">(optional)</span>
        </span>
        <textarea
          name="pitch"
          value={pitch}
          onChange={(event) => setPitch(event.target.value)}
          rows={5}
          maxLength={5000}
          placeholder="Why should the group play this next?"
          className={`${INPUT_CLASS} resize-y`}
        />
      </label>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300"
        >
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
      >
        {pending ? "Adding..." : "Add to backlog"}
      </button>
    </form>
  );
}
