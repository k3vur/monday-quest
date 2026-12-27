import { z } from "zod";
import { parseYouTubeId } from "../media/images.ts";

export const gameStatusSchema = z.enum(["backlog", "chosen", "playing", "finished"]);

export const gameIdSchema = z.string().trim().min(1, "Game id is required.");

const playerCountSchema = z
  .number()
  .int("Player counts must be whole numbers.")
  .min(1, "Player counts must be at least 1.")
  .max(99, "Player counts must be 99 or fewer.");

const optionalPlayerCountSchema = playerCountSchema
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const trailerSchema = z
  .string()
  .trim()
  .max(500, "Trailer link is too long.")
  .optional()
  .default("")
  .transform((value, ctx) => {
    if (value.length === 0) return null;
    const id = parseYouTubeId(value);
    if (id === null) {
      ctx.addIssue({
        code: "custom",
        message:
          "That does not look like a YouTube link. Use a watch, youtu.be, shorts or embed link, or leave it empty.",
      });
      return z.NEVER;
    }
    return id;
  });

const rawgIdSchema = z
  .number()
  .int("RAWG id must be a whole number.")
  .positive("RAWG id must be positive.")
  .safe("RAWG id is too large.")
  .nullable()
  .optional()
  .default(null);

const rawgScreenshotUrlSchema = z
  .url("Screenshot URLs must be valid.")
  .refine((value) => value.startsWith("https://"), "Screenshot URLs must use https.");

const screenshotUrlsSchema = z
  .array(rawgScreenshotUrlSchema)
  .max(6, "You can import up to 6 RAWG screenshots.")
  .optional()
  .default([]);

const gameFormObjectSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title is required.")
    .max(120, "Title must be 120 characters or fewer."),
  platform: z
    .string()
    .trim()
    .max(80, "Platform must be 80 characters or fewer.")
    .optional()
    .default(""),
  minPlayers: optionalPlayerCountSchema,
  maxPlayers: optionalPlayerCountSchema,
  pitch: z.string().max(5000, "Pitch must be 5000 characters or fewer.").optional().default(""),
  trailer: trailerSchema,
});

function playerRangeCheck(
  value: { minPlayers: number | null; maxPlayers: number | null },
  ctx: z.RefinementCtx,
): void {
  if (
    value.minPlayers !== null &&
    value.maxPlayers !== null &&
    value.minPlayers > value.maxPlayers
  ) {
    ctx.addIssue({
      code: "custom",
      path: ["maxPlayers"],
      message: "Maximum players cannot be less than minimum players.",
    });
  }
}

export const createGameInputSchema = gameFormObjectSchema
  .extend({ rawgId: rawgIdSchema, screenshotUrls: screenshotUrlsSchema })
  .superRefine(playerRangeCheck)
  .transform(({ trailer, ...rest }) => ({ ...rest, trailerYoutubeId: trailer }));

export const updateGameInputSchema = gameFormObjectSchema
  .extend({ id: gameIdSchema })
  .superRefine(playerRangeCheck)
  .transform(({ id, trailer, ...rest }) => ({ id, ...rest, trailerYoutubeId: trailer }));

export const listGamesInputSchema = z
  .object({ status: gameStatusSchema.optional() })
  .optional()
  .transform((value) => value ?? {});

export const getGameInputSchema = z.object({
  id: gameIdSchema,
});

export const deleteGameInputSchema = z.object({
  id: gameIdSchema,
});

export const startPlayingInputSchema = z.object({
  gameId: gameIdSchema,
});

const starsSchema = z
  .number()
  .int("Rating must be a whole number of stars.")
  .min(1, "Rating must be at least 1 star.")
  .max(5, "Rating must be at most 5 stars.");

export const finishGameInputSchema = z.object({
  gameId: gameIdSchema,
  stars: starsSchema.optional(),
});

export const rateGameInputSchema = z.object({
  gameId: gameIdSchema,
  stars: starsSchema,
});

const pitchIdSchema = z.string().trim().min(1, "Pitch id is required.");

const pitchTextSchema = z
  .string()
  .trim()
  .min(1, "Pitch is required.")
  .max(5000, "Pitch must be 5000 characters or fewer.");

export const addPitchInputSchema = z.object({
  gameId: gameIdSchema,
  text: pitchTextSchema,
});

export const editPitchInputSchema = z.object({
  id: pitchIdSchema,
  text: pitchTextSchema,
});

export const deletePitchInputSchema = z.object({
  id: pitchIdSchema,
});
