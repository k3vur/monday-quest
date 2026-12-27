import { useCallback, useEffect, useState } from "react";
import { deleteScreenshot, listScreenshots } from "../server/media/fns";
import type { ScreenshotDTO } from "../server/media/schemas";
import { MediaScreenshotGallery } from "./MediaScreenshotGallery";

export interface MediaScreenshotSectionProps {
  gameId: string;
  editable: boolean;
}

export function MediaScreenshotSection({ gameId, editable }: MediaScreenshotSectionProps) {
  const [screenshots, setScreenshots] = useState<ScreenshotDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const rows = await listScreenshots({ data: { gameId } });
    setScreenshots(rows);
  }, [gameId]);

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

  const handleDelete = useCallback(
    async (id: string) => {
      setDeletingId(id);
      setError(null);
      setStatus(null);
      try {
        await deleteScreenshot({ data: { id } });
        await refresh();
        setStatus("Screenshot removed.");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not delete the screenshot.");
      } finally {
        setDeletingId(null);
      }
    },
    [refresh],
  );

  return (
    <section className="space-y-4">
      <div className="space-y-1">
        <h2 className="text-sm font-semibold tracking-tight text-zinc-200">Screenshots</h2>
        <p className="text-xs text-zinc-500">
          Covers and screenshots are imported from RAWG when a game is created.
        </p>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      ) : null}
      {status ? (
        <p className="rounded-lg border border-violet-900/60 bg-violet-950/30 px-3 py-2 text-sm text-violet-200">
          {status}
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-zinc-500">Loading screenshots...</p>
      ) : (
        <MediaScreenshotGallery
          screenshots={screenshots}
          editable={editable}
          deletingId={deletingId}
          onDelete={(id) => {
            void handleDelete(id);
          }}
        />
      )}
    </section>
  );
}
