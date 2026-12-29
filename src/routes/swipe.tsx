import { useCallback, useEffect, useReducer, useState } from "react";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { SwipeCardStage } from "../components/SwipeCardStage";
import { SwipeReview } from "../components/SwipeReview";
import {
  createSwipeSession,
  currentSwipeCard,
  swipeProgress,
  swipeSessionReducer,
} from "../components/SwipeSession";
import {
  getRound,
  getSwipeDeck,
  recordSwipe,
  resetMySwipes,
} from "../server/voting/fns";

export const Route = createFileRoute("/swipe")({
  loader: async () => {
    const [deckResult, round] = await Promise.all([
      getSwipeDeck({ data: {} }),
      getRound({ data: {} }),
    ]);
    return {
      deck: deckResult.deck,
      ranked: round.ranked,
      unspentPoints: round.round.unspentPoints,
    };
  },
  component: SwipePage,
});

function SwipePage() {
  const data = Route.useLoaderData();
  const router = useRouter();
  const [session, dispatch] = useReducer(swipeSessionReducer, data.deck, (deck) =>
    createSwipeSession(deck, data.ranked.length),
  );
  const [pending, setPending] = useState(false);
  const [flying, setFlying] = useState<"left" | "right" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const current = currentSwipeCard(session);

  const handleSwipe = useCallback(
    async (liked: boolean) => {
      if (!current || pending || flying !== null) return;
      setPending(true);
      setError(null);
      setFlying(liked ? "right" : "left");
      try {
        await Promise.all([
          recordSwipe({ data: { gameId: current.id, liked } }),
          new Promise<void>((resolve) => {
            setTimeout(resolve, 180);
          }),
        ]);
        dispatch({ type: "swipe", liked });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not save your swipe.");
        setAttempt((value) => value + 1);
      } finally {
        setFlying(null);
        setPending(false);
      }
    },
    [current, pending, flying],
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
        void handleSwipe(false);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        void handleSwipe(true);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [session.phase, handleSwipe]);

  const refreshBudget = useCallback(() => {
    void router.invalidate();
  }, [router]);

  async function handleStartOver() {
    if (resetting) return;
    setResetting(true);
    setError(null);
    try {
      await resetMySwipes({ data: {} });
      const [deckResult, round] = await Promise.all([
        getSwipeDeck({ data: {} }),
        getRound({ data: {} }),
      ]);
      dispatch({
        type: "restart",
        deck: deckResult.deck,
        backlogCount: round.ranked.length,
      });
      await router.invalidate();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reset your swipes.");
    } finally {
      setResetting(false);
    }
  }

  if (session.phase === "empty-backlog") {
    return (
      <section className="mx-auto max-w-md space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-6 text-center">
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
      <section className="mx-auto max-w-md space-y-3 rounded-xl border border-zinc-800 bg-zinc-900 p-6 text-center">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
          You&apos;ve seen every backlog game
        </h1>
        <p className="text-sm text-zinc-400">
          Reset your swipes to go through the backlog again, or assign points from the backlog page.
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

  if (session.phase === "review") {
    return (
      <SwipeReview
        liked={session.liked}
        ranked={data.ranked}
        unspentPoints={data.unspentPoints}
        onRefresh={refreshBudget}
      />
    );
  }

  if (!current) return null;

  const progress = swipeProgress(session);

  return (
    <div className="mx-auto max-w-xl space-y-4 overflow-x-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Tinder Mode</h1>
          <p className="text-sm text-zinc-400">Like or pass on backlog games.</p>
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
        onSwipe={handleSwipe}
      />

      <div className="flex items-center justify-center gap-4">
        <button
          type="button"
          onClick={() => {
            void handleSwipe(false);
          }}
          disabled={pending || flying !== null}
          aria-label="Pass on this game"
          className="flex-1 rounded-xl border border-red-800 bg-red-950/50 px-4 py-3 text-sm font-semibold text-red-300 transition-colors hover:bg-red-900/60 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none sm:px-8"
        >
          ← Pass
        </button>
        <button
          type="button"
          onClick={() => {
            void handleSwipe(true);
          }}
          disabled={pending || flying !== null}
          aria-label="Like this game"
          className="flex-1 rounded-xl bg-violet-500 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none sm:px-8"
        >
          Like →
        </button>
      </div>

      <p className="text-center text-xs text-zinc-500">
        Drag the card, use ← / →, or tap Pass or Like. Liking never votes — you assign points at the
        end.
      </p>
    </div>
  );
}
