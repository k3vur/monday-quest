// mondayquest-backup — dedicated backup Worker for the mondayquest production
// stack (D1 database + R2 media). It runs on Cloudflare, never on the host
// Pi: no production credentials live outside Cloudflare.
//
//   - Weekly cron (Sunday 03:00 UTC, see wrangler.jsonc) runs a full backup
//     with kind "weekly".
//   - POST /trigger?kind=weekly|on-demand (default "on-demand") runs a full
//     backup on demand; GET /status lists recent backup prefixes per kind.
//     Both endpoints require `Authorization: Bearer <TRIGGER_SECRET>`.
//
// A full backup:
//   1. Exports the production D1 database via Cloudflare's REST export API
//      (POST /accounts/{account_id}/d1/database/{database_id}/export with
//      {"output_format":"polling"}, then polled with the returned bookmark
//      until a signed download URL appears) and stores the SQL dump at
//      <kind>/<ts>/d1.sql in the BACKUPS bucket.
//   2. Copies every object from the MEDIA bucket to BACKUPS at
//      <kind>/<ts>/media/<original-key> (httpMetadata preserved) and writes
//      <kind>/<ts>/media-manifest.json ([{key, size, contentType}]).
//   3. Count check: copied objects must equal listed objects, otherwise the
//      backup fails loudly — a silently incomplete backup is worse than none.
//   4. Retention: keeps the newest 8 timestamped prefixes per top-level kind
//      (weekly/, on-demand/, pre-migration/ written by the deploy CI, ...)
//      and deletes the older ones.
//
// Backup prefixes are <kind>/<YYYY-MM-DD>T<HHMMSS>Z/ (UTC), so lexicographic
// order equals chronological order.
//
// Caveat: D1 exports block other queries on the database while running.
// Acceptable at this app's scale; the weekly cron runs at low-traffic hours.
// If the simple poll loop ever proves too flaky, Cloudflare publishes an
// official Workflows "backup D1 to R2" example as the fallback.
//
// Deployed by CI (Task 4) with `wrangler deploy -c workers/backup/wrangler.jsonc`;
// the CF_API_TOKEN and TRIGGER_SECRET secrets are uploaded by CI at deploy
// time (see the comment in wrangler.jsonc). Never commit secret values.

import type {
  ExecutionContext,
  R2Bucket,
  ScheduledEvent,
} from "@cloudflare/workers-types";

interface Env {
  MEDIA: R2Bucket;
  BACKUPS: R2Bucket;
  CLOUDFLARE_ACCOUNT_ID: string;
  D1_DATABASE_ID: string;
  CF_API_TOKEN: string; // secret, uploaded by CI at deploy time
  TRIGGER_SECRET: string; // secret, uploaded by CI at deploy time
}

type BackupKind = "weekly" | "on-demand";

/** Newest timestamped prefixes kept per kind by retention. */
const RETENTION_PER_KIND = 8;
/** Recent prefixes listed per kind by GET /status. */
const STATUS_LIMIT_PER_KIND = 10;

/**
 * D1 export polling. Cloudflare's API docs warn that an in-progress export
 * is automatically cancelled unless it is continually polled, so the interval
 * stays short; the poll budget bounds the total wait for large databases.
 */
const EXPORT_POLL_INTERVAL_MS = 3000;
const EXPORT_MAX_POLLS = 100; // ~5 minutes at the interval above

/**
 * Backup timestamps look like 2026-12-30T030000Z (UTC). Only prefixes
 * matching this shape are ever counted or deleted by retention.
 */
const TIMESTAMPED_PREFIX = /^\d{4}-\d{2}-\d{2}T\d{6}Z$/;

interface BackupSummary {
  kind: BackupKind;
  prefix: string;
  d1Bytes: number;
  mediaObjects: number;
  mediaBytes: number;
}

interface MediaManifestEntry {
  key: string;
  size: number;
  contentType: string | null;
}

/** Shape of the Cloudflare API envelope around the D1 export job. */
interface CfApiEnvelope {
  success: boolean;
  errors?: { code: number; message: string }[];
  result?: D1ExportJob | null;
}

interface D1ExportJob {
  at_bookmark?: string;
  status?: "active" | "complete" | "error";
  error?: string;
  type?: string;
  success?: boolean;
  messages?: string[];
  result?: { filename?: string; signed_url?: string };
  /**
   * The API schema nests the download URL at result.result.signed_url, but
   * Cloudflare's official Workflows example reads result.signed_url
   * directly; accept both.
   */
  signed_url?: string;
}

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    try {
      if (path === "/trigger") {
        if (!authorized(request, env)) return unauthorized();
        if (request.method !== "POST") {
          return json({ error: "/trigger accepts POST only" }, 405);
        }
        const kind = parseKind(url.searchParams.get("kind"));
        if (kind === null) {
          return json(
            {
              error: `invalid kind "${url.searchParams.get("kind")}": must be "weekly" or "on-demand"`,
            },
            400,
          );
        }
        return json(await runBackup(kind, env));
      }

      if (path === "/status") {
        if (!authorized(request, env)) return unauthorized();
        if (request.method !== "GET") {
          return json({ error: "/status accepts GET only" }, 405);
        }
        return json(await backupStatus(env));
      }

      return json({ error: "not found" }, 404);
    } catch (err) {
      console.error("backup request failed:", err);
      return json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  },

  async scheduled(event: ScheduledEvent, env: Env): Promise<void> {
    console.log(`scheduled backup triggered (cron: ${event.cron})`);
    // Awaited directly (not ctx.waitUntil): a rejection must fail the
    // invocation so Cloudflare's cron retry fires — a failed weekly backup
    // must never be silent except for a log line.
    try {
      const summary = await runBackup("weekly", env);
      console.log("weekly backup complete:", JSON.stringify(summary));
    } catch (err) {
      console.error("weekly backup FAILED:", err);
      throw err;
    }
  },
};

/** "weekly" | "on-demand", defaulting to "on-demand"; null when invalid. */
function parseKind(raw: string | null): BackupKind | null {
  if (raw === null) return "on-demand";
  return raw === "weekly" || raw === "on-demand" ? raw : null;
}

function authorized(request: Request, env: Env): boolean {
  const header = request.headers.get("Authorization") ?? "";
  const presented = header.startsWith("Bearer ")
    ? header.slice("Bearer ".length).trim()
    : "";
  // Fail closed: an unset TRIGGER_SECRET authorizes nobody.
  return safeEqual(presented, env.TRIGGER_SECRET ?? "");
}

/** Constant-time comparison; false when the expected secret is empty. */
function safeEqual(a: string, b: string): boolean {
  if (b.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function unauthorized(): Response {
  return json({ error: "unauthorized: missing or invalid bearer token" }, 401);
}

async function runBackup(kind: BackupKind, env: Env): Promise<BackupSummary> {
  const prefix = `${kind}/${timestamp()}/`;

  // (1)+(2) D1 export -> <prefix>d1.sql
  const dump = await exportD1Database(env);
  await env.BACKUPS.put(`${prefix}d1.sql`, dump, {
    httpMetadata: { contentType: "application/sql" },
  });

  // (3) media copy -> <prefix>media/<key> + <prefix>media-manifest.json
  const media = await copyMedia(env, prefix);

  // (4) count check: copied must equal listed, else fail loudly.
  if (media.copied !== media.listed) {
    throw new Error(
      `media copy incomplete for ${prefix}: copied ${media.copied} of ${media.listed} listed objects`,
    );
  }

  // (5) retention across all kinds (including pre-migration/ from the deploy CI).
  await applyRetention(env);

  // (6) summary for the trigger response / cron log.
  return {
    kind,
    prefix,
    d1Bytes: dump.byteLength,
    mediaObjects: media.copied,
    mediaBytes: media.bytes,
  };
}

/**
 * Export the production D1 database through Cloudflare's REST export API and
 * return the SQL dump. The export is started with {"output_format":"polling"}
 * and then polled with the returned at_bookmark until the job completes and
 * yields a signed download URL (valid for one hour).
 */
async function exportD1Database(env: Env): Promise<ArrayBuffer> {
  const accountId = env.CLOUDFLARE_ACCOUNT_ID ?? "";
  const databaseId = env.D1_DATABASE_ID ?? "";
  if (!/^[0-9a-f]{32}$/i.test(accountId)) {
    throw new Error(
      "CLOUDFLARE_ACCOUNT_ID is not a real account id (expected 32 hex characters). " +
        "wrangler.jsonc ships a placeholder that the CI deploy step must override at deploy " +
        "time from the CLOUDFLARE_ACCOUNT_ID secret (e.g. wrangler deploy --var) — see the " +
        "comment in workers/backup/wrangler.jsonc.",
    );
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(databaseId)) {
    throw new Error(`D1_DATABASE_ID is not a valid database UUID: "${databaseId}"`);
  }
  if (!env.CF_API_TOKEN) {
    throw new Error(
      "CF_API_TOKEN is not configured (CI uploads it as a Worker secret at deploy time)",
    );
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/export`;
  const headers = {
    Authorization: `Bearer ${env.CF_API_TOKEN}`,
    "Content-Type": "application/json",
  };

  let bookmark: string | undefined;
  for (let attempt = 1; attempt <= EXPORT_MAX_POLLS; attempt++) {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(
        bookmark === undefined
          ? { output_format: "polling" }
          : { output_format: "polling", current_bookmark: bookmark },
      ),
    });
    let envelope: CfApiEnvelope;
    try {
      envelope = (await res.json()) as CfApiEnvelope;
    } catch {
      throw new Error(`D1 export API returned a non-JSON response (HTTP ${res.status})`);
    }
    if (!envelope.success) {
      throw new Error(
        `D1 export API call failed (HTTP ${res.status}): ${JSON.stringify(envelope.errors ?? [])}`,
      );
    }
    const job = envelope.result;
    if (job == null) throw new Error("D1 export API returned no job object");
    if (job.at_bookmark) bookmark = job.at_bookmark;

    if (job.status === "error" || job.error) {
      throw new Error(`D1 export job failed: ${job.error ?? "unknown error"}`);
    }
    const signedUrl = job.result?.signed_url ?? job.signed_url;
    if (job.status === "complete" || signedUrl !== undefined) {
      if (signedUrl === undefined) {
        throw new Error("D1 export completed but returned no download URL");
      }
      const dump = await fetch(signedUrl);
      if (!dump.ok) {
        throw new Error(`downloading the D1 dump failed (HTTP ${dump.status})`);
      }
      return await dump.arrayBuffer();
    }
    // Still running (HTTP 202, status "active"): keep polling — Cloudflare
    // cancels an in-progress export that is not continually polled. Never
    // re-POST without a bookmark: that could start a duplicate export.
    if (bookmark === undefined) {
      throw new Error(
        "D1 export job is still running but returned no at_bookmark to poll with",
      );
    }
    await sleep(EXPORT_POLL_INTERVAL_MS);
  }
  throw new Error(
    `D1 export did not complete within ${EXPORT_MAX_POLLS} polls ` +
      `(~${Math.round((EXPORT_MAX_POLLS * EXPORT_POLL_INTERVAL_MS) / 1000)}s)`,
  );
}

/**
 * Copy every object from MEDIA to BACKUPS under <prefix>media/, preserving
 * httpMetadata, and write <prefix>media-manifest.json. Returns the listed /
 * copied object counts and total bytes for the count check and summary.
 */
async function copyMedia(
  env: Env,
  prefix: string,
): Promise<{ listed: number; copied: number; bytes: number }> {
  const manifest: MediaManifestEntry[] = [];
  let listed = 0;
  let copied = 0;
  let bytes = 0;

  let cursor: string | undefined;
  do {
    const page = await env.MEDIA.list({ cursor, limit: 1000 });
    for (const object of page.objects) {
      listed += 1;
      const body = await env.MEDIA.get(object.key);
      if (body === null) {
        throw new Error(`media object "${object.key}" disappeared between list and get`);
      }
      await env.BACKUPS.put(`${prefix}media/${object.key}`, body.body, {
        httpMetadata: body.httpMetadata,
      });
      copied += 1;
      bytes += object.size;
      manifest.push({
        key: object.key,
        size: object.size,
        contentType: object.httpMetadata?.contentType ?? null,
      });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);

  await env.BACKUPS.put(`${prefix}media-manifest.json`, JSON.stringify(manifest, null, 2), {
    httpMetadata: { contentType: "application/json" },
  });

  return { listed, copied, bytes };
}

/** Keep the newest RETENTION_PER_KIND timestamped prefixes per kind; delete the rest. */
async function applyRetention(env: Env): Promise<void> {
  for (const kind of await listKinds(env.BACKUPS)) {
    const prefixes = (await listTimestampedPrefixes(env.BACKUPS, kind)).sort().reverse();
    for (const expired of prefixes.slice(RETENTION_PER_KIND)) {
      console.log(`retention: deleting ${kind}/${expired}/`);
      await deletePrefix(env.BACKUPS, `${kind}/${expired}/`);
    }
  }
}

/** Recent backup prefixes per kind, newest first — the agent-facing verification view. */
async function backupStatus(env: Env): Promise<Record<string, string[]>> {
  const status: Record<string, string[]> = {};
  for (const kind of await listKinds(env.BACKUPS)) {
    const prefixes = (await listTimestampedPrefixes(env.BACKUPS, kind)).sort().reverse();
    status[kind] = prefixes
      .slice(0, STATUS_LIMIT_PER_KIND)
      .map((name) => `${kind}/${name}/`);
  }
  return status;
}

/** Top-level prefixes of the backups bucket = backup kinds (weekly, on-demand, pre-migration, ...). */
async function listKinds(bucket: R2Bucket): Promise<string[]> {
  const kinds = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ delimiter: "/", cursor, limit: 1000 });
    for (const prefix of page.delimitedPrefixes) {
      kinds.add(prefix.replace(/\/$/, ""));
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return [...kinds];
}

/** Timestamped backup prefixes directly under <kind>/ (without trailing slash). */
async function listTimestampedPrefixes(bucket: R2Bucket, kind: string): Promise<string[]> {
  const prefixes: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: `${kind}/`, delimiter: "/", cursor, limit: 1000 });
    for (const prefix of page.delimitedPrefixes) {
      const name = prefix.slice(kind.length + 1).replace(/\/$/, "");
      if (TIMESTAMPED_PREFIX.test(name)) prefixes.push(name);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
  return prefixes;
}

/** Delete every object under a prefix, paging and deleting in batches of up to 1000 keys. */
async function deletePrefix(bucket: R2Bucket, prefix: string): Promise<void> {
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, cursor, limit: 1000 });
    if (page.objects.length > 0) {
      await bucket.delete(page.objects.map((object) => object.key));
    }
    // The cursor positions after the last key returned, so deleting the page
    // just listed does not disturb the remaining pagination.
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor !== undefined);
}

/** UTC timestamp for backup prefixes: YYYY-MM-DDTHHMMSSZ (sortable = chronological). */
function timestamp(): string {
  const now = new Date();
  const pad = (n: number): string => String(n).padStart(2, "0");
  return (
    `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}` +
    `T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
