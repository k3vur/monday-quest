import { Link } from "@tanstack/react-router";
import { motion } from "motion/react";
import type { GameSummary } from "../lib/types";
import { GamesCopyCoverButton } from "./GamesCopyCoverButton";
import { GamesStatusBadge } from "./GamesStatusBadge";
import { Stamp } from "./juice/primitives";

export interface DashboardPlayingCardProps {
  game: GameSummary;
  stamp?: string | null;
  animateIn?: boolean;
}

export function DashboardPlayingCard({
  game,
  stamp = null,
  animateIn = false,
}: DashboardPlayingCardProps) {
  return (
    <motion.article
      initial={animateIn ? { opacity: 0, y: 12 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: "easeOut" }}
      className="relative overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900"
    >
      <Stamp text={stamp ?? ""} show={stamp != null} />
      <div className="flex flex-col gap-4 p-4 sm:flex-row">
        <Link
          to="/games/$id"
          params={{ id: game.id }}
          className="block aspect-video w-full shrink-0 overflow-hidden rounded-lg bg-zinc-800/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500 sm:w-48"
        >
          {game.coverThumb ? (
            <img
              src={game.coverThumb}
              alt={game.title}
              className="h-full w-full object-cover"
            />
          ) : (
            <span className="flex h-full w-full items-center justify-center bg-gradient-to-br from-violet-950/70 via-zinc-900 to-zinc-950 text-3xl font-bold text-violet-500/50">
              {game.title.slice(0, 1).toUpperCase()}
            </span>
          )}
        </Link>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <GamesStatusBadge status={game.status} />
            <span className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
              Now playing
            </span>
          </div>
          <h2 className="text-xl font-semibold leading-snug tracking-tight">
            <Link
              to="/games/$id"
              params={{ id: game.id }}
              className="text-zinc-100 transition-colors hover:text-violet-300"
            >
              {game.title}
            </Link>
          </h2>
          {game.coverThumb ? (
            <GamesCopyCoverButton coverUrl={game.coverThumb} />
          ) : null}
        </div>
      </div>
    </motion.article>
  );
}
