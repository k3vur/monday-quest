import { useCallback, useEffect, useRef, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import { deleteScreenshot, listScreenshots, uploadScreenshots } from "../server/media/fns";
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
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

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

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (!editable || uploading || files.length === 0) return;
      setUploading(true);
      setError(null);
      setStatus(null);
      try {
        const form = new FormData();
        form.set("gameId", gameId);
        for (const file of files) form.append("files", file);
        const result = await uploadScreenshots({ data: form });
        await refresh();
        setStatus(
          result.added === 1 ? "1 screenshot added." : `${result.added} screenshots added.`,
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not upload screenshots.");
      } finally {
        setUploading(false);
      }
    },
    [editable, gameId, refresh, uploading],
  );

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragActive(false);
      if (!editable || uploading) return;
      const files = Array.from(event.dataTransfer.files).filter((file) =>
        file.type.startsWith("image/"),
      );
      if (files.length === 0) {
        setError("Only image files can be uploaded.");
        return;
      }
      void uploadFiles(files);
    },
    [editable, uploadFiles, uploading],
  );

  const handleInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      void uploadFiles(files);
    },
    [uploadFiles],
  );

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
      <h2 className="text-sm font-semibold tracking-tight text-zinc-200">Screenshots</h2>

      {editable ? (
        <div
          onDragEnter={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={(event) => {
            event.preventDefault();
            setDragActive(false);
          }}
          onDrop={handleDrop}
          className={`rounded-xl border border-dashed px-4 py-6 text-center transition-colors ${
            dragActive
              ? "border-violet-500 bg-violet-500/10"
              : "border-zinc-700 bg-zinc-900/60 hover:border-zinc-600"
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleInputChange}
            className="sr-only"
            aria-label="Choose screenshots to upload"
          />
          <p className="text-sm text-zinc-300">
            {uploading ? "Uploading..." : "Drag and drop screenshots here, or"}
          </p>
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            className="mt-3 rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploading ? "Uploading..." : "Choose images"}
          </button>
          <p className="mt-2 text-xs text-zinc-500">
            Up to 10 images at once, 15 MB each, 30 per game. Resized to WebP automatically.
          </p>
        </div>
      ) : null}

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
