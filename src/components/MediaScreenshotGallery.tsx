import type { ScreenshotDTO } from "../server/media/schemas";

export interface MediaScreenshotGalleryProps {
  screenshots: ScreenshotDTO[];
  editable?: boolean;
  deletingId?: string | null;
  onDelete?: (id: string) => void;
}

export function MediaScreenshotGallery({
  screenshots,
  editable = false,
  deletingId = null,
  onDelete,
}: MediaScreenshotGalleryProps) {
  if (screenshots.length === 0) {
    return <p className="text-sm text-zinc-500">No screenshots yet.</p>;
  }

  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {screenshots.map((screenshot) => (
        <li
          key={screenshot.id}
          className="group relative overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900"
        >
          <a
            href={screenshot.url}
            target="_blank"
            rel="noreferrer"
            className="block focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
          >
            <img
              src={screenshot.thumbUrl}
              alt={screenshot.caption || "Game screenshot"}
              loading="lazy"
              className="aspect-video w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
            />
          </a>
          {editable && onDelete ? (
            <button
              type="button"
              onClick={() => onDelete(screenshot.id)}
              disabled={deletingId === screenshot.id}
              aria-label="Delete screenshot"
              title="Delete screenshot"
              className="absolute top-1.5 right-1.5 flex h-7 w-7 items-center justify-center rounded-full border border-zinc-700 bg-zinc-950/80 text-zinc-300 transition-colors hover:border-red-700 hover:bg-red-950/90 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="h-4 w-4"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
