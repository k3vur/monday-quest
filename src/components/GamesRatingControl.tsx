import { useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { rateGame } from "../server/games/fns";

export interface GamesRatingControlProps {
  gameId: string;
  mine: number | null;
  average: number;
  count: number;
}

export function GamesRatingControl({
  gameId,
  mine,
  average,
  count,
}: GamesRatingControlProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function rate(stars: number) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await rateGame({ data: { gameId, stars } });
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save your rating.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
          Group rating
        </span>
        {count > 0 ? (
          <span className="text-sm font-semibold text-zinc-200">
            {average.toFixed(1)} <span className="text-violet-400">★</span>{" "}
            <span className="font-normal text-zinc-500">
              ({count} {count === 1 ? "rating" : "ratings"})
            </span>
          </span>
        ) : (
          <span className="text-sm text-zinc-500">No ratings yet</span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex items-center gap-0.5" role="group" aria-label="My rating">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              onClick={() => rate(star)}
              disabled={pending}
              aria-label={`Rate ${star} ${star === 1 ? "star" : "stars"}`}
              aria-pressed={mine === star}
              className={
                star <= (mine ?? 0)
                  ? "rounded p-0.5 text-xl leading-none text-violet-400 transition-colors hover:text-violet-300 disabled:cursor-not-allowed disabled:opacity-50"
                  : "rounded p-0.5 text-xl leading-none text-zinc-600 transition-colors hover:text-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
              }
            >
              ★
            </button>
          ))}
        </div>
        <span className="text-xs text-zinc-500">
          {mine !== null ? `Your rating: ${mine}/5` : "Click a star to rate it"}
        </span>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
