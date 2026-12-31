import { useCallback, useEffect, useReducer, useState } from "react";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { SwipeCardStage } from "../components/SwipeCardStage";
import {
  createSwipeSession,
  currentSwipeCard,
  decisionBlocked,
  swipeProgress,
  swipeSessionReducer,
} from "../components/SwipeSession";
import { LOVE_LIMIT, NOPE_LIMIT } from "../lib/config";
import { useApplySwipeDecision } from "../lib/mutations";
import { roundQueryOptions } from "../lib/queries";
import type { SwipeDecision } from "../lib/types";
import { getSwipeDeck, resetMySwipes } from "../server/voting/fns";

export const Route = createFileRoute("/swipe")({
  loader: async ({ context }) => {
    const [deckResult] = await Promise.all([
      getSwipeDeck({ data: {} }),
      context.queryClient.query({ ...roundQueryOptions, staleTime: "static" }),
    ]);
    return { deck: deckResult.deck };
  },
  component: SwipePage,
});

function SwipePage() {
  const data = Route.useLoaderData();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { data: round } = useSuspenseQuery(roundQueryOptions);
  const lovesLeft = round.round.lovesLeft;
  const myFlags = round.round.myFlags;
  const [session, dispatch] = useReducer(swipeSessionReducer, data.deck, (deck) =>
    createSwipeSession(deck, round.ranked.length),
  );
  const decisionMutation = useApplySwipeDecision();
  const [pending, setPending] = useState(false);
  const [flying, setFlying] = useState<"left" | "right" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const current = currentSwipeCard(session);

  const handleDecision = useCallback(
    async (decision: SwipeDecision) => {
      if (!current || pending || flying !== null) return;
      // Same gate as the buttons — keyboard and drag share it, so no input
      // path can reach a decision the UI shows as disabled.
      if (decisionBlocked(decision, current, lovesLeft, myFlags)) return;
      setPending(true);
      setError(null);
      setFlying(decision === "like" || decision === "love" ? "right" : "left");
      try {
        await Promise.all([
          decisionMutation.mutateAsync({ gameId: current.id, decision }),
          new Promise<void>((resolve) => {
            setTimeout(resolve, 180);
          }),
        ]);
        dispatch({ type: "swipe", decision });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not save your decision.");
        setAttempt((value) => value + 1);
      } finally {
        setFlying(null);
        setPending(false);
      }
    },
    [current, pending, flying, decisionMutation, lovesLeft, myFlags],
  );

  useEffect(() => {
    if (session.phase !== "swiping") return;
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        void handleDecision("pass");
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        void handleDecision("like");
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        void handleDecision("love");
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        void handleDecision("nope");
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [session.phase, handleDecision]);

  async function handleStartOver() {
    if (resetting) return;
    setResetting(true);
    setError(null);
    try {
      await resetMySwipes({ data: {} });
      const [deckResult, freshRound] = await Promise.all([
        getSwipeDeck({ data: {} }),
        queryClient.fetchQuery(roundQueryOptions),
      ]);
      dispatch({
        type: "restart",
        deck: deckResult.deck,
        backlogCount: freshRound.ranked.length,
      });
      await queryClient.invalidateQueries({ queryKey: ["round"] });
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset your swipes.");
    } finally {
      setResetting(false);
    }
  }

  if (session.phase === "empty-backlog") {
    return (
      <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-6 text-center">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
          Backlog is empty
        </h1>
        <p className="text-sm text-zinc-400">
          The backlog is empty — add games to start Tinder Mode.
        </p>
        <Link
          to="/games/new"
          className="inline-flex rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400"
        >
          Add games
        </Link>
      </section>
    );
  }

  if (session.phase === "empty-deck") {
    return (
      <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-6 text-center">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
          You&apos;ve seen every backlog game
        </h1>
        <p className="text-sm text-zinc-400">
          Reset your swipes to go through the backlog again, or vote from the backlog page.
        </p>
        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300"
          >
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={handleStartOver}
            disabled={resetting}
            className="rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {resetting ? "Resetting..." : "Start over"}
          </button>
          <Link
            to="/backlog"
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-violet-500 hover:text-violet-200"
          >
            Back to backlog
          </Link>
        </div>
      </section>
    );
  }

  if (session.phase === "done") {
    const { liked, loved, noped, passed } = session.counts;
    return (
      <section className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-6 text-center">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-100">Session done</h1>
        <p className="text-sm text-zinc-400">
          {liked} liked · {loved} loved · {noped} noped · {passed} passed
        </p>
        <p className="text-sm text-zinc-400">
          Loves left:{" "}
          <span className="font-semibold tabular-nums text-violet-300">{lovesLeft}</span> /{" "}
          {LOVE_LIMIT}
        </p>
        <p className="text-sm text-zinc-400">
          Your votes are already in — change them anytime on the vote page until the pick.
        </p>
        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300"
          >
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            type="button"
            onClick={handleStartOver}
            disabled={resetting}
            className="rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {resetting ? "Resetting..." : "Start over"}
          </button>
          <Link
            to="/vote"
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-violet-500 hover:text-violet-200"
          >
            Go to vote page
          </Link>
          <Link
            to="/backlog"
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-violet-500 hover:text-violet-200"
          >
            Back to backlog
          </Link>
        </div>
      </section>
    );
  }

  if (!current) return null;

  const progress = swipeProgress(session);
  const loveBlocked = decisionBlocked("love", current, lovesLeft, myFlags);
  const nopeBlocked = decisionBlocked("nope", current, lovesLeft, myFlags);
  const nopeLimitReached = myFlags >= NOPE_LIMIT && !current.myFlag;

  return (
    <div className="space-y-4 overflow-x-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Tinder Mode</h1>
          <p className="text-sm text-zinc-400">
            Swipe to decide — every decision applies your vote immediately.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span
            aria-label={`Card ${progress.position} of ${progress.total}`}
            className="text-sm font-semibold tabular-nums text-zinc-300"
          >
            {progress.position} / {progress.total}
          </span>
          <button
            type="button"
            onClick={() => dispatch({ type: "finish" })}
            disabled={pending || flying !== null}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition-colors hover:border-violet-500 hover:text-violet-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Done
          </button>
        </div>
      </header>

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300"
        >
          {error}
        </p>
      ) : null}

      <SwipeCardStage
        key={`${current.id}:${attempt}`}
        card={current}
        pending={pending}
        flying={flying}
        onDecision={(decision) => {
          void handleDecision(decision);
        }}
      />

      <div className="space-y-2">
        <div className="flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => {
              void handleDecision("pass");
            }}
            disabled={pending || flying !== null}
            aria-label="Pass on this game"
            className="flex-1 rounded-xl border border-red-800 bg-red-950/50 px-4 py-3 text-sm font-semibold text-red-300 transition-colors hover:bg-red-900/60 disabled:cursor-not-allowed disabled:opacity-50"
          >
            ← Pass
          </button>
          <button
            type="button"
            onClick={() => {
              void handleDecision("like");
            }}
            disabled={pending || flying !== null}
            aria-label="Like this game"
            className="flex-1 rounded-xl bg-violet-500 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Like →
          </button>
        </div>
        <div className="flex items-center justify-center gap-4">
          <button
            type="button"
            onClick={() => {
              void handleDecision("love");
            }}
            disabled={pending || flying !== null || loveBlocked}
            aria-label="Love this game"
            aria-pressed={current.myVote === "love"}
            title={loveBlocked ? "Loves used" : undefined}
            className={
              current.myVote === "love"
                ? "flex-1 rounded-xl border border-violet-500 bg-violet-500/25 px-4 py-2 text-sm font-semibold text-violet-200 transition-colors hover:bg-violet-500/35 disabled:cursor-not-allowed disabled:opacity-50"
                : "flex-1 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-violet-500 hover:text-violet-200 disabled:cursor-not-allowed disabled:opacity-50"
            }
          >
            ♥ Love
          </button>
          <button
            type="button"
            onClick={() => {
              void handleDecision("nope");
            }}
            disabled={pending || flying !== null || nopeBlocked}
            aria-label="Nope this game"
            aria-pressed={current.myFlag}
            title={nopeLimitReached ? "Nope limit reached" : undefined}
            className={
              current.myFlag
                ? "flex-1 rounded-xl border border-red-800 bg-red-950/60 px-4 py-2 text-sm font-semibold text-red-300 transition-colors disabled:cursor-not-allowed disabled:opacity-50"
                : "flex-1 rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:border-red-800 hover:text-red-300 disabled:cursor-not-allowed disabled:opacity-50"
            }
          >
            {current.myFlag ? "Noped" : "Nope"}
          </button>
        </div>
      </div>

      <p className="text-center text-xs text-zinc-500">
        Drag the card, use ← / → / ↑ / ↓, or tap the buttons. Decisions apply immediately —
        change votes anytime on the vote page until the pick.
      </p>
    </div>
  );
}
