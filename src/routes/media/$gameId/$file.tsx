import { createFileRoute } from "@tanstack/react-router";
import { requireSession } from "../../../server/auth/session";
import { getDb } from "../../../server/db/client";
import { isMediaFilename, resolveMediaFile } from "../../../server/media/images";
import { findScreenshotFileRow } from "../../../server/media/service";
import { openMedia } from "../../../server/media/store";

const CACHE_CONTROL = "private, max-age=86400";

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

        try {
          if (!isMediaFilename(params.file)) {
            return new Response("Media file not found.", { status: 404 });
          }
          // Path traversal guard (resolve/prefix validation over both path
          // segments); the store only ever receives the DB row's filename.
          resolveMediaFile(params.gameId, params.file);
        } catch {
          return new Response("Invalid media path.", { status: 400 });
        }

        const row = await findScreenshotFileRow(getDb(), params.gameId, params.file);
        if (!row) {
          return new Response("Media file not found.", { status: 404 });
        }

        const media = await openMedia(params.gameId, row.filename);
        if (!media) {
          return new Response("Media file not found.", { status: 404 });
        }

        return new Response(media.body, {
          status: 200,
          headers: {
            "Content-Type": row.contentType,
            "Cache-Control": CACHE_CONTROL,
          },
        });
      },
    },
  },
});
