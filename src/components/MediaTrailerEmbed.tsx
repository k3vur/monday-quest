import { useState } from "react";

export interface MediaTrailerEmbedProps {
  youtubeId: string;
  /** Start directly on the iframe (used when another surface already showed a play overlay). */
  autoPlay?: boolean;
}

export function MediaTrailerEmbed({ youtubeId, autoPlay = false }: MediaTrailerEmbedProps) {
  const [playing, setPlaying] = useState(autoPlay);
  const encodedId = encodeURIComponent(youtubeId);

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900">
      {playing ? (
        <iframe
          className="h-full w-full"
          src={`https://www.youtube-nocookie.com/embed/${encodedId}?autoplay=1`}
          title="Game trailer"
          // YouTube's player rejects embed requests without a Referer
          // ("Error 153: video player configuration error"). The global
          // Referrer-Policy: no-referrer header would strip it, so override
          // per-iframe: origin only, never path/query.
          referrerPolicy="strict-origin-when-cross-origin"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
          allowFullScreen
          loading="lazy"
        />
      ) : (
        <button
          type="button"
          onClick={() => setPlaying(true)}
          aria-label="Play trailer"
          className="group relative block h-full w-full cursor-pointer"
        >
          <img
            src={`https://i.ytimg.com/vi/${encodedId}/hqdefault.jpg`}
            alt="Trailer preview"
            loading="lazy"
            className="h-full w-full object-cover"
          />
          <span className="absolute inset-0 flex items-center justify-center bg-zinc-950/35 transition-colors group-hover:bg-zinc-950/15">
            <span className="flex h-14 w-14 items-center justify-center rounded-full bg-violet-500 text-white shadow-lg transition-transform group-hover:scale-105">
              <svg viewBox="0 0 24 24" fill="currentColor" className="ml-0.5 h-6 w-6" aria-hidden="true">
                <path d="M8 5v14l11-7z" />
              </svg>
            </span>
          </span>
        </button>
      )}
    </div>
  );
}
