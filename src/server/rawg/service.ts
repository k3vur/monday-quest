import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { MAX_IMPORT_BYTES, MAX_RAWG_IMAGES_PER_GAME, MAX_RAWG_RESPONSE_BYTES } from "../../lib/config.ts";
import { rawgGameDetailSchema, rawgSearchResponseSchema } from "./schemas.ts";
import type { RawgGameResult } from "./schemas.ts";

const RAWG_GAMES_URL = "https://api.rawg.io/api/games";
const RAWG_MEDIA_HOSTNAME = "media.rawg.io";
const UNAVAILABLE_MESSAGE = "RAWG search is unavailable right now. Try again in a moment.";
const CONFIGURED_MESSAGE = "RAWG search is not configured. Set RAWG_API_KEY in the server environment.";

const RESERVED_IPV4_CIDRS = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.0.2.0/24",
  "192.88.99.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "198.51.100.0/24",
  "203.0.113.0/24",
  "224.0.0.0/4",
  "240.0.0.0/4",
] as const;

const RESERVED_IPV6_CIDRS = [
  "2001::/32",
  "2001:2::/48",
  "2001:10::/28",
  "2001:20::/28",
  "2001:db8::/32",
  "2002::/16",
  "3fff::/20",
  "5f00::/16",
] as const;
const RESERVED_IPV6 = new BlockList();
for (const cidr of RESERVED_IPV6_CIDRS) {
  const separator = cidr.lastIndexOf("/");
  RESERVED_IPV6.addSubnet(
    cidr.slice(0, separator),
    Number(cidr.slice(separator + 1)),
    "ipv6",
  );
}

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

function ipv4Value(address: string): number {
  return address.split(".").reduce((value, part) => value * 256 + Number(part), 0) >>> 0;
}

function inIpv4Cidr(address: number, cidr: string): boolean {
  const [base, rawBits] = cidr.split("/");
  const bits = Number(rawBits);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return ((address & mask) >>> 0) === (ipv4Value(base ?? "") & mask) >>> 0;
}

export function isPublicIpAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const value = ipv4Value(address);
    return !RESERVED_IPV4_CIDRS.some((cidr) => inIpv4Cidr(value, cidr));
  }
  if (family === 6) {
    const first = Number.parseInt(address.split(":", 1)[0] || "0", 16);
    return (first & 0xe000) === 0x2000 && !RESERVED_IPV6.check(address, "ipv6");
  }
  return false;
}

export async function assertPublicRawgMediaHost(
  lookupFn: typeof lookup = lookup,
): Promise<void> {
  const addresses = await lookupFn(RAWG_MEDIA_HOSTNAME, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some((entry) => !isPublicIpAddress(entry.address))) {
    throw new Error("RAWG media host failed network safety validation.");
  }
}

async function cancelResponse(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    void 0;
  }
}

async function readResponseBytes(response: Response, limit: number): Promise<Buffer | null> {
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
  const chunks: Buffer[] = [];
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
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

async function fetchRawgJson(url: URL): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new Error(UNAVAILABLE_MESSAGE);
  }
  if (!response.ok) {
    await cancelResponse(response);
    throw new Error(UNAVAILABLE_MESSAGE);
  }
  try {
    const bytes = await readResponseBytes(response, MAX_RAWG_RESPONSE_BYTES);
    if (!bytes) throw new Error("Invalid response size");
    return JSON.parse(bytes.toString("utf8")) as unknown;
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

export async function fetchRawgImage(
  value: string,
  maxBytes: number = MAX_IMPORT_BYTES,
  options: { lookupFn?: typeof lookup } = {},
): Promise<Buffer | null> {
  const url = normalizeRawgImageUrl(value);
  const limit = Math.min(maxBytes, MAX_IMPORT_BYTES);
  if (!url || limit <= 0) return null;
  try {
    await assertPublicRawgMediaHost(options.lookupFn ?? lookup);
    const response = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      await cancelResponse(response);
      return null;
    }
    const contentType = response.headers.get("content-type") ?? "";
    if (!contentType.startsWith("image/")) {
      await cancelResponse(response);
      return null;
    }
    const bytes = await readResponseBytes(response, limit);
    return bytes && bytes.byteLength > 0 ? bytes : null;
  } catch {
    return null;
  }
}
