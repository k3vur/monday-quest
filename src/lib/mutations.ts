import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { updateMyName } from "../server/auth/fns";
import { createGame, deleteGame, finishGame, updateGame } from "../server/games/fns";
import { applySwipeDecision, confirmPick, flagGame, pickNow, setVote, unflagGame } from "../server/voting/fns";
import type { GameSummary, SwipeDecision } from "./types";

// --- Vote mutation (optimistic) ---

export function useSetVote() {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: ({ gameId, level }: { gameId: string; level: "ok" | "love" | "none" }) =>
      setVote({ data: { gameId, level } }),
    onMutate: async ({ gameId, level }) => {
      await queryClient.cancelQueries({ queryKey: ["round"] });
      const previousRound = queryClient.getQueryData(["round"]);

      queryClient.setQueryData(["round"], (old: unknown) => {
        if (!old || typeof old !== "object" || !("ranked" in old)) return old;
        const round = old as { ranked: GameSummary[] };
        return {
          ...round,
          ranked: round.ranked.map((g) =>
            g.id === gameId
              ? { ...g, myVote: level === "none" ? null : level }
              : g,
          ),
        };
      });

      return { previousRound };
    },
    onError: (_err, _vars, context) => {
      if (context?.previousRound) {
        queryClient.setQueryData(["round"], context.previousRound);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["round"] });
      queryClient.invalidateQueries({ queryKey: ["games"] });
      // Safety net: refresh loader data on pages not yet migrated to Query
      void router.invalidate();
    },
  });
}

// --- Flag (nope) mutation (optimistic) ---

export function useFlagGame() {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: ({ gameId, currentlyFlagged }: { gameId: string; currentlyFlagged: boolean }) =>
      currentlyFlagged
        ? unflagGame({ data: { gameId } })
        : flagGame({ data: { gameId } }),
    onMutate: async ({ gameId, currentlyFlagged }) => {
      await queryClient.cancelQueries({ queryKey: ["round"] });
      const previousRound = queryClient.getQueryData(["round"]);

      queryClient.setQueryData(["round"], (old: unknown) => {
        if (!old || typeof old !== "object" || !("ranked" in old)) return old;
        const round = old as { ranked: GameSummary[] };
        return {
          ...round,
          ranked: round.ranked.map((g) =>
            g.id === gameId
              ? {
                  ...g,
                  myFlag: !currentlyFlagged,
                  flagCount: g.flagCount + (currentlyFlagged ? -1 : 1),
                }
              : g,
          ),
        };
      });

      return { previousRound };
    },
    onError: (_err, _vars, context) => {
      if (context?.previousRound) {
        queryClient.setQueryData(["round"], context.previousRound);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["round"] });
      queryClient.invalidateQueries({ queryKey: ["games"] });
      void router.invalidate();
    },
  });
}

// --- Swipe decision mutation (optimistic) ---

export function useApplySwipeDecision() {
  const queryClient = useQueryClient();
  const router = useRouter();

  return useMutation({
    mutationFn: ({ gameId, decision }: { gameId: string; decision: SwipeDecision }) =>
      applySwipeDecision({ data: { gameId, decision } }),
    onMutate: async ({ gameId, decision }) => {
      await queryClient.cancelQueries({ queryKey: ["round"] });
      const previousRound = queryClient.getQueryData(["round"]);

      queryClient.setQueryData(["round"], (old: unknown) => {
        if (!old || typeof old !== "object" || !("ranked" in old)) return old;
        const state = old as {
          round: { lovesLeft: number; myFlags: number };
          ranked: GameSummary[];
        };
        const game = state.ranked.find((g) => g.id === gameId);
        if (!game) return old;

        const prevVote = game.myVote;
        const prevFlag = game.myFlag;
        let lovesLeft = state.round.lovesLeft;
        let myFlags = state.round.myFlags;
        let myVote = game.myVote;
        let myFlag = game.myFlag;
        let flagCount = game.flagCount;

        switch (decision) {
          case "like":
            myVote = "ok";
            if (prevVote === "love") lovesLeft += 1;
            if (prevFlag) {
              myFlag = false;
              flagCount -= 1;
              myFlags -= 1;
            }
            break;
          case "pass":
            if (prevVote === "love") lovesLeft += 1;
            myVote = null;
            break;
          case "love":
            if (prevVote !== "love") lovesLeft -= 1;
            myVote = "love";
            if (prevFlag) {
              myFlag = false;
              flagCount -= 1;
              myFlags -= 1;
            }
            break;
          case "nope":
            if (prevVote === "love") lovesLeft += 1;
            myVote = null;
            if (!prevFlag) {
              myFlag = true;
              flagCount += 1;
              myFlags += 1;
            }
            break;
        }

        return {
          ...state,
          round: {
            ...state.round,
            lovesLeft: Math.max(0, lovesLeft),
            myFlags: Math.max(0, myFlags),
          },
          ranked: state.ranked.map((g) =>
            g.id === gameId
              ? { ...g, myVote, myFlag, flagCount: Math.max(0, flagCount) }
              : g,
          ),
        };
      });

      return { previousRound };
    },
    onError: (_err, _vars, context) => {
      if (context?.previousRound) {
        queryClient.setQueryData(["round"], context.previousRound);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["round"] });
      queryClient.invalidateQueries({ queryKey: ["games"] });
      void router.invalidate();
    },
  });
}

// --- Pick mutations ---

export function usePickNow() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: () => pickNow({ data: {} }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["round"] });
      queryClient.invalidateQueries({ queryKey: ["games"] });
      void router.invalidate();
    },
  });
}

export function useConfirmPick() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: ({ gameId }: { gameId: string }) => confirmPick({ data: { gameId } }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["round"] });
      queryClient.invalidateQueries({ queryKey: ["games"] });
      void router.invalidate();
    },
  });
}

// --- Game lifecycle mutations ---

export function useFinishGame() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: ({ gameId }: { gameId: string }) =>
      finishGame({ data: { gameId } }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["round"] });
      queryClient.invalidateQueries({ queryKey: ["games"] });
      void router.invalidate();
    },
  });
}

// --- Game CRUD mutations ---

export function useCreateGame() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: (data: {
      title: string;
      pitch: string;
      trailer: string;
      rawgId: number;
      rawgSlug: string | null;
    }) => createGame({ data }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["games"] });
      queryClient.invalidateQueries({ queryKey: ["round"] });
      void router.invalidate();
    },
  });
}

export function useUpdateGame() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: (data: { id: string; title: string; pitch: string; trailer: string }) =>
      updateGame({ data }),
    onSettled: (_data, _err, vars) => {
      queryClient.invalidateQueries({ queryKey: ["games"] });
      queryClient.invalidateQueries({ queryKey: ["games", vars.id] });
      queryClient.invalidateQueries({ queryKey: ["round"] });
      void router.invalidate();
    },
  });
}

export function useDeleteGame() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: ({ id }: { id: string }) => deleteGame({ data: { id } }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["games"] });
      queryClient.invalidateQueries({ queryKey: ["round"] });
      void router.invalidate();
    },
  });
}

// --- User mutations ---

export function useUpdateName() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: ({ name }: { name: string }) => updateMyName({ data: { name } }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["me"] });
      void router.invalidate();
    },
  });
}
