import { z } from "zod";

export const rawgSearchInputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(2, "Type at least 2 characters to search.")
    .max(100),
});

export interface RawgGameResult {
  rawgId: number;
  title: string;
  slug: string | null;
  released: string | null;
  coverUrl: string | null;
  platforms: string[];
}

const rawgScreenshotSchema = z.object({
  image: z.string().catch(""),
});

const rawgPlatformSchema = z.object({
  platform: z
    .object({
      name: z.string().catch(""),
    })
    .catch({ name: "" }),
});

const rawgGameSchema = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string().catch(""),
  released: z.string().nullable().catch(null),
  background_image: z.string().nullable().catch(null),
  short_screenshots: z.array(rawgScreenshotSchema).catch([]),
  platforms: z.array(rawgPlatformSchema).catch([]),
});

export const rawgSearchResponseSchema = z.object({
  results: z.array(rawgGameSchema),
});

export const rawgGameDetailSchema = rawgGameSchema;
