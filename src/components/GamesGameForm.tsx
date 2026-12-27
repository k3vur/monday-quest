import { useState } from "react";
import type { FormEvent } from "react";

export interface GamesGameFormValues {
  title?: string;
  platform?: string;
  minPlayers?: number | null;
  maxPlayers?: number | null;
  pitch?: string;
  trailer?: string;
  rawgId?: number | null;
  screenshotUrls?: string[];
}

export interface GamesGameFormPayload {
  title: string;
  platform: string;
  minPlayers: number | null;
  maxPlayers: number | null;
  pitch: string;
  trailer: string;
  rawgId: number | null;
  screenshotUrls: string[];
}

export interface GamesGameFormProps {
  initialValues?: GamesGameFormValues;
  submitLabel: string;
  pendingLabel?: string;
  onSubmit: (payload: GamesGameFormPayload) => Promise<void>;
  titleValue?: string;
  onTitleChange?: (value: string) => void;
  platformValue?: string;
  onPlatformChange?: (value: string) => void;
}

const INPUT_CLASS =
  "w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-violet-500 focus:outline-none";
const LABEL_CLASS = "block space-y-1.5";
const LABEL_TEXT_CLASS = "text-sm font-medium text-zinc-300";
const HINT_CLASS = "text-xs text-zinc-500";

function toInputString(value: number | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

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

function parsePlayerCount(
  raw: string,
  label: string,
): { value: number | null; error: string | null } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { value: null, error: null };
  if (!/^\d+$/.test(trimmed)) {
    return { value: null, error: `${label} must be a whole number.` };
  }
  const value = Number(trimmed);
  if (value < 1) return { value: null, error: `${label} must be at least 1.` };
  if (value > 99) return { value: null, error: `${label} must be 99 or fewer.` };
  return { value, error: null };
}

export function GamesGameForm({
  initialValues,
  submitLabel,
  pendingLabel = "Saving...",
  onSubmit,
  titleValue,
  onTitleChange,
  platformValue,
  onPlatformChange,
}: GamesGameFormProps) {
  const [internalTitle, setInternalTitle] = useState(initialValues?.title ?? "");
  const [internalPlatform, setInternalPlatform] = useState(initialValues?.platform ?? "");
  const [minPlayers, setMinPlayers] = useState(toInputString(initialValues?.minPlayers));
  const [maxPlayers, setMaxPlayers] = useState(toInputString(initialValues?.maxPlayers));
  const [pitch, setPitch] = useState(initialValues?.pitch ?? "");
  const [trailer, setTrailer] = useState(initialValues?.trailer ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const title = titleValue ?? internalTitle;
  const platform = platformValue ?? internalPlatform;
  const setTitle = (value: string) => {
    if (onTitleChange) onTitleChange(value);
    else setInternalTitle(value);
  };
  const setPlatform = (value: string) => {
    if (onPlatformChange) onPlatformChange(value);
    else setInternalPlatform(value);
  };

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

    const min = parsePlayerCount(minPlayers, "Minimum players");
    if (min.error) {
      setError(min.error);
      return;
    }
    const max = parsePlayerCount(maxPlayers, "Maximum players");
    if (max.error) {
      setError(max.error);
      return;
    }
    if (min.value !== null && max.value !== null && min.value > max.value) {
      setError("Maximum players cannot be less than minimum players.");
      return;
    }

    setPending(true);
    try {
      await onSubmit({
        title: trimmedTitle,
        platform: platform.trim(),
        minPlayers: min.value,
        maxPlayers: max.value,
        pitch,
        trailer: trailer.trim(),
        rawgId: initialValues?.rawgId ?? null,
        screenshotUrls: initialValues?.screenshotUrls ?? [],
      });
      setPending(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the game. Please try again.");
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
        <span className={LABEL_TEXT_CLASS}>Platform</span>
        <input
          type="text"
          name="platform"
          value={platform}
          onChange={(event) => setPlatform(event.target.value)}
          maxLength={80}
          placeholder="PC / Switch / PS5"
          className={INPUT_CLASS}
        />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className={LABEL_CLASS}>
          <span className={LABEL_TEXT_CLASS}>Min players</span>
          <input
            type="number"
            name="minPlayers"
            inputMode="numeric"
            min={1}
            max={99}
            step={1}
            value={minPlayers}
            onChange={(event) => setMinPlayers(event.target.value)}
            placeholder="Any"
            className={INPUT_CLASS}
          />
        </label>
        <label className={LABEL_CLASS}>
          <span className={LABEL_TEXT_CLASS}>Max players</span>
          <input
            type="number"
            name="maxPlayers"
            inputMode="numeric"
            min={1}
            max={99}
            step={1}
            value={maxPlayers}
            onChange={(event) => setMaxPlayers(event.target.value)}
            placeholder="Any"
            className={INPUT_CLASS}
          />
        </label>
      </div>
      <p className={HINT_CLASS}>Leave player counts empty if they do not matter.</p>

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

      <button
        type="submit"
        disabled={pending || title.trim().length === 0}
        className="w-full rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
      >
        {pending ? pendingLabel : submitLabel}
      </button>
    </form>
  );
}
