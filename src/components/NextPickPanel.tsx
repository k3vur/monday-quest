import { useState } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import { motion } from "motion/react";
import { NOPE_BLOCK_THRESHOLD } from "../lib/config";
import type { GameSummary } from "../lib/types";
import type { StandingEntry } from "../server/voting/engine";
import { confirmPick } from "../server/voting/fns";
import { confirmThenCelebrate } from "./juice/flow";
import { JUICE } from "./juice/timing";
import { SparkleBurst } from "./juice/primitives";
import { preselectedPickId } from "./NextPickState";
import { VotingBreakdownBadge } from "./VotingBreakdownBadge";

export interface NextPickPanelProps {
  standings: readonly StandingEntry[];
  backlog: readonly GameSummary[];
  onAccepted?: () => void;
}

export function NextPickPanel({ standings, backlog, onAccepted }: NextPickPanelProps) {
  const router = useRouter();
  const backlogIds = new Set(backlog.map((game) => game.id));
  const standingById = new Map(standings.map((entry) => [entry.gameId, entry]));
  const preselected = preselectedPickId(standings, backlogIds);
  const [selected, setSelected] = useState<string | null>(preselected);
  const [pending, setPending] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedGame = backlog.find((game) => game.id === selected) ?? null;
  const selectedStanding = selected ? standingById.get(selected) : undefined;
  const selectedFlagCount = selectedGame
    ? Math.max(selectedGame.flagCount, selectedStanding?.flagCount ?? 0)
    : 0;
  const selectedBlocked = selectedFlagCount >= NOPE_BLOCK_THRESHOLD;

  async function handleConfirm() {
    if (!selected || pending) return;
    setPending(true);
    setError(null);
    try {
      await confirmThenCelebrate({
        mutate: async () => {
          await confirmPick({ data: { gameId: selected } });
        },
        onConfirmed: () => {
          setAccepted(true);
          onAccepted?.();
        },
        refresh: async () => {
          await router.invalidate();
        },
        settleMs: JUICE.pickBannerMs,
      });
    } catch (err) {
      setAccepted(false);
      setError(err instanceof Error ? err.message : "Could not pick the next game.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5">
      <div className="space-y-1">
        <h2 className="text-lg font-semibold tracking-tight text-zinc-100">
          Confirm the next game
        </h2>
        <p className="text-sm text-zinc-400">
          {preselected
            ? "The top eligible game from the standings is pre-selected. Accept it, or pick any other backlog game instead."
            : "Pick any backlog game to play next — it starts playing as soon as you confirm."}
        </p>
      </div>

      {accepted ? (
        <div className="relative rounded-xl border border-violet-500 bg-violet-500/10 p-6 text-center">
          <p className="text-lg font-semibold text-violet-200">Quest accepted!</p>
          <p className="mt-1 text-sm text-violet-300/80">
            {selectedGame ? `${selectedGame.title} starts playing now.` : "The next game starts playing now."}
          </p>
          <SparkleBurst show={accepted} />
        </div>
      ) : backlog.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-800 bg-zinc-950/40 p-4 text-center">
          <p className="text-sm font-semibold text-zinc-200">No backlog games to pick from.</p>
          <p className="mt-1 text-sm text-zinc-400">
            Add a game, then come back here to confirm it as the next one.
          </p>
          <Link
            to="/games/new"
            className="mt-3 inline-flex rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400"
          >
            Add a game
          </Link>
        </div>
      ) : (
        <fieldset className="space-y-2">
          <legend className="sr-only">Choose the next game</legend>
          {backlog.map((game) => {
            const standing = standingById.get(game.id);
            const flagCount = Math.max(game.flagCount, standing?.flagCount ?? 0);
            const score = standing?.score ?? game.score;
            const blocked = flagCount >= NOPE_BLOCK_THRESHOLD;
            const checked = selected === game.id;
            return (
              <label
                key={game.id}
                className={
                  checked
                    ? "flex cursor-pointer items-center gap-3 rounded-lg border border-violet-500 bg-violet-500/10 p-3 transition-colors"
                    : "flex cursor-pointer items-center gap-3 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3 transition-colors hover:border-zinc-700"
                }
              >
                <input
                  type="radio"
                  name="next-game"
                  value={game.id}
                  checked={checked}
                  onChange={() => setSelected(game.id)}
                  className="h-4 w-4 shrink-0 accent-violet-500"
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="line-clamp-1 text-sm font-semibold text-zinc-100">
                      {game.title}
                    </span>
                    {blocked ? (
                      <span className="rounded-full bg-red-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-300">
                        Blocked
                      </span>
                    ) : null}
                    {game.id === preselected ? (
                      <span className="rounded-full border border-violet-600 bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-300">
                        Top eligible
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                    <span className="tabular-nums">
                      {score} {score === 1 ? "point" : "points"}
                    </span>
                    <VotingBreakdownBadge
                      loves={standing?.loves ?? game.loves}
                      oks={standing?.oks ?? game.oks}
                      heat={standing?.heat ?? game.heat}
                    />
                    <span>
                      {flagCount} {flagCount === 1 ? "nope" : "nopes"}
                    </span>
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>
      )}

      {selectedBlocked && selectedGame ? (
        <p
          role="alert"
          className="rounded-lg border border-red-800 bg-red-950/50 px-3 py-2 text-sm text-red-300"
        >
          {selectedGame.title} is blocked by {selectedFlagCount} group nope flags. Picking it
          overrides the group&apos;s nopes.
        </p>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300"
        >
          {error}
        </p>
      ) : null}

      {accepted ? null : (
      <div className="flex flex-wrap items-center gap-3">
        <motion.button
          type="button"
          onClick={handleConfirm}
          disabled={!selected || pending || backlog.length === 0}
          whileTap={{ scale: JUICE.pressScale }}
          className="rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending ? "Accepting..." : "Accept Quest"}
        </motion.button>
        {selected && !pending ? (
          <span className="text-xs text-zinc-500">
            {selectedGame ? `Next game: ${selectedGame.title}` : null}
          </span>
        ) : null}
      </div>
      )}
    </section>
  );
}
