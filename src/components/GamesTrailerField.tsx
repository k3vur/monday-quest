export interface GamesTrailerFieldProps {
  value: string;
  onChange: (value: string) => void;
  // Game title used for the "Search YouTube" link — the live title state in
  // the edit form, the fixed RAWG match title in the add form.
  titleForSearch: string;
}

const INPUT_CLASS =
  "w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-base text-zinc-100 placeholder:text-zinc-600 focus:border-violet-500 focus:outline-none";
const LABEL_CLASS = "block space-y-1.5";
const LABEL_TEXT_CLASS = "text-sm font-medium text-zinc-300";
const HINT_CLASS = "text-xs text-zinc-500";

export function trailerHint(value: string): { tone: "hint" | "ok" | "warn"; text: string } | null {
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

export function GamesTrailerField({ value, onChange, titleForSearch }: GamesTrailerFieldProps) {
  const hint = trailerHint(value);

  return (
    <>
      <label className={LABEL_CLASS}>
        <span className={LABEL_TEXT_CLASS}>Trailer</span>
        <input
          type="url"
          name="trailer"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="https://www.youtube.com/watch?v=..."
          className={INPUT_CLASS}
        />
        <a
          href={`https://www.youtube.com/results?search_query=${encodeURIComponent(
            `${titleForSearch.trim()} trailer`,
          )}`}
          target="_blank"
          rel="noreferrer"
          className="w-fit text-xs font-medium text-violet-300 transition-colors hover:text-violet-200"
        >
          Search YouTube for “{titleForSearch.trim() || "the game"} trailer” ↗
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
    </>
  );
}
