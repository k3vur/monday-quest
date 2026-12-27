import { createServerFn } from "@tanstack/react-start";
import { withSession } from "../auth/fns.ts";
import { schemaValidator } from "../auth/schemas.ts";
import { getDb } from "../db/client.ts";
import { deleteScreenshotInputSchema, listScreenshotsInputSchema } from "./schemas.ts";
import type { ScreenshotDTO } from "./schemas.ts";
import { listGameScreenshots, removeScreenshot } from "./service.ts";

export const deleteScreenshot = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(deleteScreenshotInputSchema))
  .handler(async ({ context, data }) => {
    await removeScreenshot(getDb(), data.id, context.user);
    return {};
  });

export const listScreenshots = createServerFn({ method: "GET" })
  .middleware([withSession])
  .validator(schemaValidator(listScreenshotsInputSchema))
  .handler(async ({ data }): Promise<ScreenshotDTO[]> => {
    return await listGameScreenshots(getDb(), data.gameId);
  });
