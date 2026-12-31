import { useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { Link } from "@tanstack/react-router";
import { motion } from "motion/react";
import type { SwipeCard } from "../lib/types";
import { rawgGameUrl } from "../lib/rawg";
import { MediaTrailerEmbed } from "./MediaTrailerEmbed";
import { SWIPE_THRESHOLD } from "./SwipeSession";
import { VotingScoreBar } from "./VotingScoreBar";

export interface SwipeCardStageProps {
  card: SwipeCard;
  pending: boolean;
  flying: "left" | "right" | null;
  onDecision: (decision: "like" | "pass") => void;
}

export function SwipeCardStage({ card, pending, flying, onDecision }: SwipeCardStageProps) {
  const hasTrailer = card.trailerYoutubeId !== null;
  const shots = card.screenshots;
  const hasShots = shots.length > 0;
  const [mode, setMode] = useState<"shots" | "trailer">(hasShots ? "shots" : "trailer");
  const [slideIndex, setSlideIndex] = useState(0);
  const [drag, setDrag] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef(0);
  const pointerIdRef = useRef<number | null>(null);
  const movedRef = useRef(false);

  useEffect(() => {
    if (!dragging) return;
    function handleMove(event: PointerEvent) {
      if (event.pointerId !== pointerIdRef.current) return;
      const dx = event.clientX - startXRef.current;
      if (Math.abs(dx) > 8) movedRef.current = true;
      setDrag(dx);
    }
    function handleUp(event: PointerEvent) {
      if (event.pointerId !== pointerIdRef.current) return;
      const dx = event.clientX - startXRef.current;
      pointerIdRef.current = null;
      setDragging(false);
      setDrag(0);
      if (dx >= SWIPE_THRESHOLD) {
        onDecision("like");
      } else if (dx <= -SWIPE_THRESHOLD) {
        onDecision("pass");
      }
    }
    function handleCancel(event: PointerEvent) {
      if (event.pointerId !== pointerIdRef.current) return;
      pointerIdRef.current = null;
      setDragging(false);
      setDrag(0);
    }
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleCancel);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleCancel);
    };
  }, [dragging, onDecision]);

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (pending || flying) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointerIdRef.current = event.pointerId;
    startXRef.current = event.clientX;
    movedRef.current = false;
    setDrag(0);
    setDragging(true);
  }

  function handleClickCapture(event: ReactMouseEvent<HTMLDivElement>) {
    if (!movedRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    movedRef.current = false;
  }

  const showTrailer = mode === "trailer" && hasTrailer;
  const safeIndex = shots.length === 0 ? 0 : Math.min(slideIndex, shots.length - 1);
  const shot = shots[safeIndex];
  const offset = flying === "right" ? 600 : flying === "left" ? -600 : drag;
  const rotation = flying === "right" ? 18 : flying === "left" ? -18 : drag / 20;
  const opacity = flying ? 0 : Math.max(0.35, 1 - Math.abs(drag) / 400);
  const transition = dragging ? "none" : "transform 180ms ease-out, opacity 180ms ease-out";
  const stampPopped = Math.abs(drag) >= SWIPE_THRESHOLD || flying !== null;

  return (
    <div
      onPointerDown={handlePointerDown}
      onClickCapture={handleClickCapture}
      onDragStart={(event) => event.preventDefault()}
      style={{
        transform: `translateX(${offset}px) rotate(${rotation}deg)`,
        opacity,
        transition,
      }}
      className="relative touch-none select-none overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl shadow-black/40"
    >
      {drag > 20 || flying === "right" ? (
        <motion.span
          className="pointer-events-none absolute left-4 top-16 z-20 -rotate-12 rounded-lg border-2 border-violet-400 bg-zinc-950/80 px-3 py-1 text-lg font-bold uppercase tracking-wider text-violet-300"
          initial={false}
          animate={{ scale: stampPopped ? 1.15 : 1 }}
          transition={{ type: "spring", stiffness: 500, damping: 15 }}
        >
          Like
        </motion.span>
      ) : null}
      {drag < -20 || flying === "left" ? (
        <motion.span
          className="pointer-events-none absolute right-4 top-16 z-20 rotate-12 rounded-lg border-2 border-red-500 bg-zinc-950/80 px-3 py-1 text-lg font-bold uppercase tracking-wider text-red-300"
          initial={false}
          animate={{ scale: stampPopped ? 1.15 : 1 }}
          transition={{ type: "spring", stiffness: 500, damping: 15 }}
        >
          Pass
        </motion.span>
      ) : null}

      <div className="relative overflow-hidden border-b border-zinc-800 bg-zinc-950">
        {showTrailer && card.trailerYoutubeId ? (
          <MediaTrailerEmbed youtubeId={card.trailerYoutubeId} />
        ) : hasShots && shot ? (
          <div className="aspect-video w-full">
            <img
              src={shot.url}
              alt={shot.caption || card.title}
              draggable={false}
              className="h-full w-full object-cover"
            />
          </div>
        ) : (
          <div className="flex aspect-video w-full items-center justify-center bg-gradient-to-br from-violet-950/70 via-zinc-900 to-zinc-950">
            <span className="text-6xl font-bold tracking-tight text-violet-500/50">
              {card.title.slice(0, 1).toUpperCase()}
            </span>
          </div>
        )}

        {hasTrailer && hasShots ? (
          <div className="absolute left-2 top-2 z-10 flex gap-1 rounded-lg border border-zinc-800 bg-zinc-950/80 p-1">
            <button
              type="button"
              onClick={() => setMode("shots")}
              aria-pressed={mode === "shots"}
              className={
                mode === "shots"
                  ? "rounded-md bg-violet-500/25 px-2 py-1 text-[11px] font-semibold text-violet-200"
                  : "rounded-md px-2 py-1 text-[11px] font-semibold text-zinc-400 transition-colors hover:text-zinc-200"
              }
            >
              Screenshots
            </button>
            <button
              type="button"
              onClick={() => setMode("trailer")}
              aria-pressed={mode === "trailer"}
              className={
                mode === "trailer"
                  ? "rounded-md bg-violet-500/25 px-2 py-1 text-[11px] font-semibold text-violet-200"
                  : "rounded-md px-2 py-1 text-[11px] font-semibold text-zinc-400 transition-colors hover:text-zinc-200"
              }
            >
              Trailer
            </button>
          </div>
        ) : null}

        {!showTrailer && shots.length > 1 ? (
          <>
            <button
              type="button"
              aria-label="Previous screenshot"
              onClick={() => setSlideIndex((safeIndex - 1 + shots.length) % shots.length)}
              className="absolute inset-y-0 left-0 w-1/3 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            />
            <button
              type="button"
              aria-label="Next screenshot"
              onClick={() => setSlideIndex((safeIndex + 1) % shots.length)}
              className="absolute inset-y-0 right-0 w-1/3 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500"
            />
            <div className="pointer-events-none absolute bottom-2 left-1/2 z-10 flex -translate-x-1/2 gap-1">
              {shots.map((item, index) => (
                <span
                  key={item.id}
                  className={
                    index === safeIndex
                      ? "h-1.5 w-4 rounded-full bg-violet-400"
                      : "h-1.5 w-1.5 rounded-full bg-zinc-600"
                  }
                />
              ))}
            </div>
            <span className="pointer-events-none absolute bottom-2 right-3 z-10 text-[11px] font-medium text-zinc-300">
              {safeIndex + 1} / {shots.length}
            </span>
          </>
        ) : null}
      </div>

      <div className="space-y-3 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 className="text-xl font-semibold leading-snug tracking-tight">
              <Link
                to="/games/$id"
                params={{ id: card.id }}
                className="text-zinc-100 transition-colors hover:text-violet-300"
              >
                {card.title}
              </Link>
            </h2>
            {card.rawgSlug ? (
              <a
                href={rawgGameUrl(card.rawgSlug)}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-zinc-500 transition-colors hover:text-violet-300"
              >
                Details on RAWG ↗
              </a>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {card.blocked ? (
              <span className="rounded-full border border-red-700 bg-red-950/70 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-300">
                Blocked
              </span>
            ) : null}
            {card.flagCount > 0 ? (
              <span className="text-[11px] text-zinc-400">
                {card.flagCount} nope {card.flagCount === 1 ? "flag" : "flags"}
              </span>
            ) : null}
          </div>
        </div>

        {card.pitch ? (
          <p className="line-clamp-4 whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">
            {card.pitch}
          </p>
        ) : (
          <p className="text-sm italic text-zinc-500">No pitch yet.</p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-3">
          <div className="min-w-32 flex-1">
            <VotingScoreBar
              score={card.score}
              maxScore={Math.max(card.score, 1)}
              blocked={card.blocked}
            />
          </div>
          <p className="text-xs text-zinc-400">
            Your vote:{" "}
            <span className="font-semibold text-violet-300">
              {card.myVote === "love" ? "♥" : card.myVote === "ok" ? "ok" : "—"}
            </span>
          </p>
        </div>
      </div>
    </div>
  );
}
