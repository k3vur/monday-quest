import { z } from "zod";

export interface ScreenshotDTO {
  id: string;
  filename: string;
  url: string;
  thumbUrl: string;
  caption: string;
  uploadedBy: string;
  createdAt: string;
}

export const listScreenshotsInputSchema = z.object({
  gameId: z.string().trim().min(1, "Game id is required."),
});

export const deleteScreenshotInputSchema = z.object({
  id: z.string().trim().min(1, "Screenshot id is required."),
});
