import { z } from "zod";
import { SWIPE_DECISIONS } from "../../lib/types.ts";

export const gameIdSchema = z.string().trim().min(1, "Game id is required.");

export const emptyInputSchema = z.object({}).optional();

export const gameIdInputSchema = z.object({
  gameId: gameIdSchema,
});

export const setVoteInputSchema = z.object({
  gameId: gameIdSchema,
  level: z.enum(["ok", "love", "none"]),
});

export const flagGameInputSchema = z.object({
  gameId: gameIdSchema,
});

export const unflagGameInputSchema = z.object({
  gameId: gameIdSchema,
});

export const recordSwipeInputSchema = z.object({
  gameId: gameIdSchema,
  liked: z.boolean(),
});

export const applySwipeDecisionInputSchema = z.object({
  gameId: gameIdSchema,
  decision: z.enum(SWIPE_DECISIONS),
});

export const confirmPickInputSchema = z.object({
  gameId: gameIdSchema,
});
