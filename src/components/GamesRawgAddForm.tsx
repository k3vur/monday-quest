import { useState } from "react";
import { motion } from "motion/react";
import { JUICE } from "./juice/timing";
import type { FormEvent } from "react";
import type { RawgGameResult } from "../server/rawg/schemas";
import { clientErrorMessage } from "../lib/errors";
import { GamesTrailerField } from "./GamesTrailerField";

export interface GamesRawgAddFormPayload {
  pitch: string;
  trailer: string;
}

export interface GamesRawgAddFormProps {
  result: RawgGameResult;
  onChangeSelection: () => void;
  onSubmit: (payload: GamesRawgAddFormPayload) => Promise<void>;
  // Set when the selected RAWG match is already in the group library; the
  // save button is disabled and the reason is shown. Should stay null when
  // the library index is up to date (the search list blocks selection).
  duplicateReason?: string | null;
}

const INPUT_CLASS =
  "w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-base text-zinc-100 placeholder:text-zinc-600 focus:border-violet-500 focus:outline-none";
const LABEL_CLASS = "block space-y-1.5";
const LABEL_TEXT_CLASS = "text-sm font-medium text-zinc-300";

export function GamesRawgAddForm({
  result,
  onChangeSelection,
  onSubmit,
  duplicateReason = null,
}: GamesRawgAddFormProps) {
  const [pitch, setPitch] = useState("");
  const [trailer, setTrailer] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || duplicateReason !== null) return;
    setError(null);
    setPending(true);
    try {
      await onSubmit({ pitch: pitch.trim(), trailer: trailer.trim() });
      setPending(false);
    } catch (err) {
      setError(clientErrorMessage(err, "Could not add the game. Please try again."));
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      {result.coverUrl ? (
        <img
          src={result.coverUrl}
          alt=""
          className="aspect-video w-full rounded-lg border border-zinc-800 bg-zinc-800 object-cover"
        />
      ) : null}

      <div className="space-y-1">
        <p className="text-lg font-semibold leading-snug text-zinc-100">{result.title}</p>
        <p className="text-xs text-zinc-500">
          {result.released ? `${result.released.slice(0, 4)} · ` : ""}
          {result.platforms.join(", ") || "No platform info"}
        </p>
        <p className="text-xs text-zinc-500">
          Cover and screenshots are imported from RAWG when you save.
        </p>
      </div>

      <motion.button whileTap={{ scale: JUICE.pressScale }}
        type="button"
        onClick={onChangeSelection}
        className="text-xs font-medium text-violet-300 underline-offset-2 hover:underline"
      >
        ← Change selection
      </motion.button>

      <label className={LABEL_CLASS}>
        <span className={LABEL_TEXT_CLASS}>
          Pitch <span className="font-normal text-zinc-500">(optional)</span>
        </span>
        <textarea
          name="pitch"
          value={pitch}
          onChange={(event) => setPitch(event.target.value)}
          rows={4}
          maxLength={5000}
          placeholder="Why should the group play this next?"
          className={`${INPUT_CLASS} resize-y`}
        />
      </label>

      <GamesTrailerField value={trailer} onChange={setTrailer} titleForSearch={result.title} />

      {duplicateReason ? (
        <p
          role="alert"
          className="rounded-lg border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-sm text-amber-200"
        >
          {duplicateReason} — this game cannot be added again.
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300"
        >
          {error}
        </p>
      ) : null}

      <motion.button whileTap={{ scale: JUICE.pressScale }}
        type="submit"
        disabled={pending || duplicateReason !== null}
        className="w-full rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? "Adding..." : "Add to backlog"}
      </motion.button>
    </form>
  );
}
