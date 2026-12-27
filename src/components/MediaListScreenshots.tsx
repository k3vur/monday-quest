import { useEffect, useState } from "react";
import { listScreenshots } from "../server/media/fns";
import type { ScreenshotDTO } from "../server/media/schemas";
import { MediaScreenshotGallery } from "./MediaScreenshotGallery";

export interface MediaListScreenshotsProps {
  gameId: string;
  editable?: boolean;
}

export function MediaListScreenshots({ gameId, editable = false }: MediaListScreenshotsProps) {
  const [screenshots, setScreenshots] = useState<ScreenshotDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listScreenshots({ data: { gameId } })
      .then((rows) => {
        if (!cancelled) setScreenshots(rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load screenshots.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  if (loading) return <p className="text-sm text-zinc-500">Loading screenshots...</p>;
  if (error) {
    return (
      <p role="alert" className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300">
        {error}
      </p>
    );
  }
  return <MediaScreenshotGallery screenshots={screenshots} editable={editable} />;
}
