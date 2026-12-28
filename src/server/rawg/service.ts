import { MAX_IMPORT_BYTES, MAX_RAWG_IMAGES_PER_GAME, MAX_RAWG_RESPONSE_BYTES } from "../../lib/config.ts";
import { rawgGameDetailSchema, rawgSearchResponseSchema } from "./schemas.ts";
import type { RawgGameResult } from "./schemas.ts";

const RAWG_GAMES_URL = "https://api.rawg.io/api/games";
const RAWG_MEDIA_HOSTNAME = "media.rawg.io";
const UNAVAILABLE_MESSAGE = "RAWG search is unavailable right now. Try again in a moment.";
const CONFIGURED_MESSAGE = "RAWG search is not configured. Set RAWG_API_KEY in the server environment.";

export function rawgApiKey(): string | null {
  const raw = process.env.RAWG_API_KEY;
  if (!raw) return null;
  const key = raw.trim();
  return key === "" ? null : key;
}

export function normalizeRawgImageUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      url.hostname !== RAWG_MEDIA_HOSTNAME ||
      url.port !== "" ||
      url.username !== "" ||
      url.password !== ""
    ) {
      return null;
    }
    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function isRedirectResponse(response: Response): boolean {
  return response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400);
}

async function cancelResponse(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    void 0;
  }
}

function concatChunks(chunks: Uint8Array[], total: number): Uint8Array {
  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

async function readResponseBytes(response: Response, limit: number): Promise<Uint8Array | null> {
  if (limit <= 0) {
    await cancelResponse(response);
    return null;
  }
  if (!response.body) return null;
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > limit) {
    await cancelResponse(response);
    return null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return concatChunks(chunks, total);
}

async function fetchRawgJson(url: URL): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error(UNAVAILABLE_MESSAGE);
  }
  if (isRedirectResponse(response)) {
    await cancelResponse(response);
    throw new Error(UNAVAILABLE_MESSAGE);
  }
  if (!response.ok) {
    await cancelResponse(response);
    throw new Error(UNAVAILABLE_MESSAGE);
  }
  try {
    const bytes = await readResponseBytes(response, MAX_RAWG_RESPONSE_BYTES);
    if (!bytes) throw new Error("Invalid response size");
    // "fatal" rejects invalid UTF-8 instead of silently replacing it.
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(UNAVAILABLE_MESSAGE);
  }
}

function requireApiKey(): string {
  const key = rawgApiKey();
  if (key === null) throw new Error(CONFIGURED_MESSAGE);
  return key;
}

function normalizePlatforms(platforms: Array<{ platform: { name: string } }>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of platforms) {
    const name = entry.platform.name.trim();
    if (name === "" || seen.has(name)) continue;
    seen.add(name);
    result.push(name);
    if (result.length >= 4) break;
  }
  return result;
}

export async function searchRawgGames(query: string): Promise<RawgGameResult[]> {
  const url = new URL(RAWG_GAMES_URL);
  url.searchParams.set("search", query);
  url.searchParams.set("key", requireApiKey());
  url.searchParams.set("page_size", "8");

  const body = await fetchRawgJson(url);
  const parsed = rawgSearchResponseSchema.safeParse(body);
  if (!parsed.success) throw new Error(UNAVAILABLE_MESSAGE);

  return parsed.data.results.map((game) => ({
    rawgId: game.id,
    title: game.name,
    slug: game.slug.length > 0 ? game.slug : null,
    released: game.released ?? null,
    coverUrl: normalizeRawgImageUrl(game.background_image),
    platforms: normalizePlatforms(game.platforms),
  }));
}

export async function getRawgGameImageUrls(rawgId: number): Promise<string[]> {
  if (!Number.isSafeInteger(rawgId) || rawgId <= 0) return [];
  const url = new URL(`${RAWG_GAMES_URL}/${rawgId}`);
  url.searchParams.set("key", requireApiKey());
  const body = await fetchRawgJson(url);
  const parsed = rawgGameDetailSchema.safeParse(body);
  if (!parsed.success) throw new Error(UNAVAILABLE_MESSAGE);

  const candidates = [
    parsed.data.background_image,
    ...parsed.data.short_screenshots.map((screenshot) => screenshot.image),
  ];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const candidate of candidates) {
    const normalized = normalizeRawgImageUrl(candidate);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
    if (result.length >= MAX_RAWG_IMAGES_PER_GAME) break;
  }
  return result;
}

export interface FetchedRawgImage {
  bytes: Uint8Array;
  contentType: string;
}

// Private/special-use address validation (DNS lookup + CIDR blocklist) was
// removed for the Cloudflare Workers port: Workers `fetch` cannot reach
// loopback/private ranges and the Workers runtime has no node:dns API. The
// https-only fixed-host allowlist (media.rawg.io), credential/port checks,
// redirect rejection, timeout, and streaming byte cap remain the guardrails.
export async function fetchRawgImage(
  value: string,
  maxBytes: number = MAX_IMPORT_BYTES,
): Promise<FetchedRawgImage | null> {
  const url = normalizeRawgImageUrl(value);
  const limit = Math.min(maxBytes, MAX_IMPORT_BYTES);
  if (!url || limit <= 0) return null;
  try {
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
    });
    if (isRedirectResponse(response)) {
      await cancelResponse(response);
      return null;
    }
    if (!response.ok) {
      await cancelResponse(response);
      return null;
    }
    const contentType = (response.headers.get("content-type") ?? "")
      .split(";")[0]!
      .trim()
      .toLowerCase();
    if (!contentType.startsWith("image/")) {
      await cancelResponse(response);
      return null;
    }
    const bytes = await readResponseBytes(response, limit);
    return bytes && bytes.byteLength > 0 ? { bytes, contentType } : null;
  } catch {
    return null;
  }
}
