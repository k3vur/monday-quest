import { rawgSearchResponseSchema } from "./schemas.ts";
import type { RawgGameResult } from "./schemas.ts";

const RAWG_GAMES_URL = "https://api.rawg.io/api/games";
const UNAVAILABLE_MESSAGE = "RAWG search is unavailable right now. Try again in a moment.";

export function rawgApiKey(): string | null {
  const raw = process.env.RAWG_API_KEY;
  if (!raw) return null;
  const key = raw.trim();
  return key === "" ? null : key;
}

function normalizeScreenshots(screenshots: Array<{ image: string }>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const shot of screenshots) {
    const url = shot.image;
    if (!url.startsWith("https://")) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    result.push(url);
    if (result.length >= 6) break;
  }
  return result;
}

function normalizePlatforms(platforms: Array<{ platform: { name: string } }>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of platforms) {
    const name = entry.platform.name.trim();
    if (name === "") continue;
    if (seen.has(name)) continue;
    seen.add(name);
    result.push(name);
    if (result.length >= 4) break;
  }
  return result;
}

export async function searchRawgGames(query: string): Promise<RawgGameResult[]> {
  const key = rawgApiKey();
  if (key === null) {
    throw new Error("RAWG search is not configured. Set RAWG_API_KEY in the server environment.");
  }

  const url = new URL(RAWG_GAMES_URL);
  url.searchParams.set("search", query);
  url.searchParams.set("key", key);
  url.searchParams.set("page_size", "8");

  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  } catch {
    throw new Error(UNAVAILABLE_MESSAGE);
  }

  if (!response.ok) throw new Error(UNAVAILABLE_MESSAGE);

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new Error(UNAVAILABLE_MESSAGE);
  }

  const parsed = rawgSearchResponseSchema.parse(body);

  return parsed.results.map((game) => ({
    rawgId: game.id,
    title: game.name,
    released: game.released ?? null,
    coverUrl: game.background_image ?? null,
    screenshotUrls: normalizeScreenshots(game.short_screenshots),
    platforms: normalizePlatforms(game.platforms),
  }));
}
