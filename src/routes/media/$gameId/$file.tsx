import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { createFileRoute } from "@tanstack/react-router";
import { requireSession } from "../../../server/auth/session";
import { getDb } from "../../../server/db/client";
import { isMediaFilename, resolveMediaFile } from "../../../server/media/images";
import { hasScreenshotFileRow } from "../../../server/media/service";

const MEDIA_HEADERS = {
  "Content-Type": "image/webp",
  "Cache-Control": "private, max-age=86400",
};

export const Route = createFileRoute("/media/$gameId/$file")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        try {
          await requireSession();
        } catch (error) {
          const status =
            typeof error === "object" &&
            error !== null &&
            "status" in error &&
            (error as { status?: unknown }).status === 403
              ? 403
              : 401;
          return new Response(status === 403 ? "Forbidden." : "Please sign in to view media.", {
            status,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        }

        let filePath: string;
        try {
          if (!isMediaFilename(params.file)) {
            return new Response("Media file not found.", { status: 404 });
          }
          filePath = resolveMediaFile(params.gameId, params.file);
        } catch {
          return new Response("Invalid media path.", { status: 400 });
        }

        if (!(await hasScreenshotFileRow(getDb(), params.gameId, params.file))) {
          return new Response("Media file not found.", { status: 404 });
        }

        let fileStat;
        try {
          fileStat = await stat(filePath);
        } catch {
          return new Response("Media file not found.", { status: 404 });
        }
        if (!fileStat.isFile()) {
          return new Response("Media file not found.", { status: 404 });
        }

        const stream = Readable.toWeb(createReadStream(filePath)) as ReadableStream<Uint8Array>;
        return new Response(stream, {
          status: 200,
          headers: {
            ...MEDIA_HEADERS,
            "Content-Length": String(fileStat.size),
          },
        });
      },
    },
  },
});
