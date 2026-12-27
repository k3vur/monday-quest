import { createServerFn } from "@tanstack/react-start";
import { schemaValidator } from "../auth/schemas.ts";
import { requireSession } from "../auth/session.ts";
import { getDb } from "../db/client.ts";
import { deleteScreenshotInputSchema, listScreenshotsInputSchema } from "./schemas.ts";
import type { ScreenshotDTO } from "./schemas.ts";
import { addGameScreenshots, listGameScreenshots, removeScreenshot } from "./service.ts";
import type { UploadFileInput } from "./service.ts";

async function parseUploadFormData(form: FormData): Promise<{ gameId: string; files: UploadFileInput[] }> {
  const rawGameId = form.get("gameId");
  const gameId = typeof rawGameId === "string" ? rawGameId.trim() : "";
  if (gameId.length === 0) throw new Error("Game id is required.");

  const entries = [...form.getAll("files"), ...form.getAll("files[]")];
  const files: UploadFileInput[] = [];
  for (const entry of entries) {
    if (typeof entry === "string") throw new Error("Only image files can be uploaded.");
    files.push({ name: entry.name, type: entry.type, bytes: Buffer.from(await entry.arrayBuffer()) });
  }
  return { gameId, files };
}

export const uploadScreenshots = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    if (!(input instanceof FormData)) {
      throw new Error("Screenshots must be uploaded as multipart form data.");
    }
    return input;
  })
  .handler(async ({ data }) => {
    const user = await requireSession();
    const { gameId, files } = await parseUploadFormData(data);
    const result = await addGameScreenshots(getDb(), {
      gameId,
      uploadedBy: user.id,
      files,
    });
    return { added: result.added };
  });

export const deleteScreenshot = createServerFn({ method: "POST" })
  .validator(schemaValidator(deleteScreenshotInputSchema))
  .handler(async ({ data }) => {
    const user = await requireSession();
    await removeScreenshot(getDb(), data.id, user);
    return {};
  });

export const listScreenshots = createServerFn({ method: "GET" })
  .validator(schemaValidator(listScreenshotsInputSchema))
  .handler(async ({ data }): Promise<ScreenshotDTO[]> => {
    await requireSession();
    return listGameScreenshots(getDb(), data.gameId);
  });
