import { z } from "zod";

export const gameIdSchema = z.string().trim().min(1, "Game id is required.");

export const emptyInputSchema = z.object({}).optional();

export const gameIdInputSchema = z.object({
  gameId: gameIdSchema,
});

export const castPointsInputSchema = z.object({
  gameId: gameIdSchema,
  points: z
    .number()
    .int("Points must be a whole number.")
    .min(1, "Cast at least 1 point."),
});

export const revokePointsInputSchema = z.object({
  castId: z.string().trim().min(1, "Cast id is required."),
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

export const confirmPickInputSchema = z.object({
  gameId: gameIdSchema,
});
