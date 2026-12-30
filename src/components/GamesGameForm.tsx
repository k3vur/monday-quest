import { useState } from "react";
import { motion } from "motion/react";
import { JUICE } from "./juice/timing";
import type { FormEvent } from "react";
import { clientErrorMessage } from "../lib/errors";

export interface GamesGameFormValues {
  title?: string;
  pitch?: string;
  trailer?: string;
}

export interface GamesGameFormPayload {
  title: string;
  pitch: string;
  trailer: string;
}

export interface GamesGameFormProps {
  initialValues?: GamesGameFormValues;
  submitLabel: string;
  pendingLabel?: string;
  onSubmit: (payload: GamesGameFormPayload) => Promise<void>;
}

const INPUT_CLASS =
  "w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-violet-500 focus:outline-none";
const LABEL_CLASS = "block space-y-1.5";
const LABEL_TEXT_CLASS = "text-sm font-medium text-zinc-300";
const HINT_CLASS = "text-xs text-zinc-500";

function trailerHint(value: string): { tone: "hint" | "ok" | "warn"; text: string } | null {
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) {
    return { tone: "ok", text: `Using YouTube video id ${trimmed}.` };
  }
  if (
    /^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtube-nocookie\.com)\/(watch|shorts|embed)\b/i.test(
      trimmed,
    ) ||
    /^https?:\/\/youtu\.be\/[A-Za-z0-9_-]{11}(?:[?&#/]|$)/i.test(trimmed)
  ) {
    return { tone: "ok", text: "We will pull the YouTube video id from this link." };
  }
  return {
    tone: "warn",
    text: "That does not look like a YouTube link yet. Watch, youtu.be, shorts and embed links work.",
  };
}

export function GamesGameForm({
  initialValues,
  submitLabel,
  pendingLabel = "Saving...",
  onSubmit,
}: GamesGameFormProps) {
  const [title, setTitle] = useState(initialValues?.title ?? "");
  const [pitch, setPitch] = useState(initialValues?.pitch ?? "");
  const [trailer, setTrailer] = useState(initialValues?.trailer ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hint = trailerHint(trailer);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError(null);

    const trimmedTitle = title.trim();
    if (trimmedTitle.length === 0) {
      setError("Title is required.");
      return;
    }

    setPending(true);
    try {
      await onSubmit({
        title: trimmedTitle,
        pitch,
        trailer: trailer.trim(),
      });
      setPending(false);
    } catch (err) {
      setError(clientErrorMessage(err, "Could not save the game. Please try again."));
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5" noValidate>
      <label className={LABEL_CLASS}>
        <span className={LABEL_TEXT_CLASS}>
          Title <span className="text-violet-400">*</span>
        </span>
        <input
          type="text"
          name="title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={120}
          required
          autoFocus
          placeholder="e.g. Hades"
          className={INPUT_CLASS}
        />
      </label>

      <label className={LABEL_CLASS}>
        <span className={LABEL_TEXT_CLASS}>Pitch</span>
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

      <label className={LABEL_CLASS}>
        <span className={LABEL_TEXT_CLASS}>Trailer</span>
        <input
          type="url"
          name="trailer"
          value={trailer}
          onChange={(event) => setTrailer(event.target.value)}
          placeholder="https://www.youtube.com/watch?v=..."
          className={INPUT_CLASS}
        />
        <a
          href={`https://www.youtube.com/results?search_query=${encodeURIComponent(
            `${title.trim()} trailer`,
          )}`}
          target="_blank"
          rel="noreferrer"
          className="w-fit text-xs font-medium text-violet-300 transition-colors hover:text-violet-200"
        >
          Search YouTube for “{title.trim() || "the game"} trailer” ↗
        </a>
      </label>
      {hint ? (
        <p
          className={
            hint.tone === "warn"
              ? "text-xs text-amber-400"
              : "text-xs text-violet-300"
          }
        >
          {hint.text}
        </p>
      ) : (
        <p className={HINT_CLASS}>Paste a YouTube link (watch, youtu.be, shorts, embed) or leave empty.</p>
      )}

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
        disabled={pending || title.trim().length === 0}
        className="w-full rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
      >
        {pending ? pendingLabel : submitLabel}
      </motion.button>
    </form>
  );
}
