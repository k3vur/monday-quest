import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchRawgImage,
  getRawgGameImageUrls,
  normalizeRawgImageUrl,
  rawgApiKey,
  searchRawgGames,
} from "../../src/server/rawg/service";

const CONFIGURED_MESSAGE =
  "RAWG search is not configured. Set RAWG_API_KEY in the server environment.";
const UNAVAILABLE_MESSAGE = "RAWG search is unavailable right now. Try again in a moment.";
let previousKey: string | undefined;

beforeEach(() => {
  previousKey = process.env.RAWG_API_KEY;
  process.env.RAWG_API_KEY = "test-key";
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (previousKey === undefined) delete process.env.RAWG_API_KEY;
  else process.env.RAWG_API_KEY = previousKey;
});

function stubFetch(fn: typeof fetch): void {
  vi.stubGlobal("fetch", fn);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("rawgApiKey", () => {
  it("returns null when unset or blank and trims configured keys", () => {
    delete process.env.RAWG_API_KEY;
    expect(rawgApiKey()).toBeNull();
    process.env.RAWG_API_KEY = "   ";
    expect(rawgApiKey()).toBeNull();
    process.env.RAWG_API_KEY = "  abc123  ";
    expect(rawgApiKey()).toBe("abc123");
  });
});

describe("searchRawgGames", () => {
  it("throws a configuration error when the API key is missing", async () => {
    delete process.env.RAWG_API_KEY;
    await expect(searchRawgGames("witcher")).rejects.toThrow(CONFIGURED_MESSAGE);
  });

  it("normalizes metadata without returning screenshot URLs to the browser", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        count: 2,
        results: [
          {
            id: 3498,
            name: "Grand Theft Auto V",
            slug: "grand-theft-auto-v",
            released: "2013-09-17",
            background_image: "https://media.rawg.io/media/games/20a/cover.jpg",
            short_screenshots: [
              { id: -1, image: "https://media.rawg.io/media/games/20a/s1.jpg" },
            ],
            platforms: [
              { platform: { id: 4, name: "PC", slug: "pc" } },
              { platform: { id: 18, name: "PlayStation 4", slug: "playstation4" } },
              { platform: { id: 4, name: "PC", slug: "pc" } },
              { platform: { id: 1, name: "Xbox One", slug: "xbox-one" } },
              { platform: { id: 7, name: "Nintendo Switch", slug: "nintendo-switch" } },
              { platform: { id: 3, name: "iOS", slug: "ios" } },
            ],
          },
          {
            id: 32,
            name: "The Witcher 3: Wild Hunt",
            released: null,
            background_image: "https://attacker.invalid/cover.jpg",
            short_screenshots: [],
            platforms: [],
          },
        ],
      }),
    );
    stubFetch(fetchMock);

    const results = await searchRawgGames("gta");

    expect(results).toEqual([
      {
        rawgId: 3498,
        title: "Grand Theft Auto V",
        slug: "grand-theft-auto-v",
        released: "2013-09-17",
        coverUrl: "https://media.rawg.io/media/games/20a/cover.jpg",
        platforms: ["PC", "PlayStation 4", "Xbox One", "Nintendo Switch"],
      },
      {
        rawgId: 32,
        title: "The Witcher 3: Wild Hunt",
        slug: null,
        released: null,
        coverUrl: null,
        platforms: [],
      },
    ]);
    expect(results[0]).not.toHaveProperty("screenshotUrls");
  });

  it("requests the fixed games endpoint with search, key and page_size", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ results: [] }));
    stubFetch(fetchMock);

    await searchRawgGames("hollow knight");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [urlArg, options] = fetchMock.mock.calls[0];
    const url = String(urlArg);
    expect(url).toContain("https://api.rawg.io/api/games");
    expect(url).toContain("search=hollow+knight");
    expect(url).toContain("key=test-key");
    expect(url).toContain("page_size=8");
    expect(options).toMatchObject({ redirect: "manual" });
  });

  it("uses a friendly error for HTTP, redirect, network, and schema failures", async () => {
    stubFetch(vi.fn().mockResolvedValue(new Response("nope", { status: 429 })));
    await expect(searchRawgGames("witcher")).rejects.toThrow(UNAVAILABLE_MESSAGE);

    stubFetch(
      vi.fn().mockResolvedValue(
        new Response(null, {
          status: 302,
          headers: { location: "https://attacker.invalid/" },
        }),
      ),
    );
    await expect(searchRawgGames("witcher")).rejects.toThrow(UNAVAILABLE_MESSAGE);

    stubFetch(vi.fn().mockRejectedValue(new Error("network down")));
    await expect(searchRawgGames("witcher")).rejects.toThrow(UNAVAILABLE_MESSAGE);

    stubFetch(vi.fn().mockResolvedValue(jsonResponse({ results: [{ id: "bad" }] })));
    await expect(searchRawgGames("witcher")).rejects.toThrow(UNAVAILABLE_MESSAGE);
  });
});

describe("getRawgGameImageUrls", () => {
  it("fetches details by id and returns only deduplicated RAWG media URLs", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        id: 3498,
        name: "Hades",
        background_image: "https://media.rawg.io/media/cover.jpg",
        short_screenshots: [
          { image: "https://media.rawg.io/media/s1.jpg" },
          { image: "https://media.rawg.io/media/s2.jpg" },
          { image: "https://media.rawg.io/media/s1.jpg" },
          { image: "http://media.rawg.io/media/s3.jpg" },
          { image: "https://attacker.invalid/s4.jpg" },
          { image: "https://media.rawg.io/media/s5.jpg" },
          { image: "https://media.rawg.io/media/s6.jpg" },
          { image: "https://media.rawg.io/media/s7.jpg" },
          { image: "https://media.rawg.io/media/s8.jpg" },
        ],
        platforms: [],
      }),
    );
    stubFetch(fetchMock);

    const urls = await getRawgGameImageUrls(3498);

    expect(urls).toEqual([
      "https://media.rawg.io/media/cover.jpg",
      "https://media.rawg.io/media/s1.jpg",
      "https://media.rawg.io/media/s2.jpg",
      "https://media.rawg.io/media/s5.jpg",
      "https://media.rawg.io/media/s6.jpg",
      "https://media.rawg.io/media/s7.jpg",
    ]);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "https://api.rawg.io/api/games/3498?key=test-key",
    );
  });

  it("requires a key and rejects malformed detail responses safely", async () => {
    delete process.env.RAWG_API_KEY;
    await expect(getRawgGameImageUrls(3498)).rejects.toThrow(CONFIGURED_MESSAGE);

    process.env.RAWG_API_KEY = "test-key";
    stubFetch(vi.fn().mockResolvedValue(jsonResponse({ id: "bad" })));
    await expect(getRawgGameImageUrls(3498)).rejects.toThrow(UNAVAILABLE_MESSAGE);
  });
});

describe("RAWG image URL and fetch safety", () => {
  it("accepts only HTTPS media.rawg.io URLs without credentials or custom ports", () => {
    expect(normalizeRawgImageUrl("https://media.rawg.io/media/a.jpg")).toBe(
      "https://media.rawg.io/media/a.jpg",
    );
    expect(normalizeRawgImageUrl("http://media.rawg.io/media/a.jpg")).toBeNull();
    expect(normalizeRawgImageUrl("https://attacker.invalid/a.jpg")).toBeNull();
    expect(normalizeRawgImageUrl("https://media.rawg.io:444/a.jpg")).toBeNull();
    expect(normalizeRawgImageUrl("https://user@media.rawg.io/a.jpg")).toBeNull();
  });

  it("fetches an allowed image with manual redirect handling and returns bytes plus type", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(bytes, { headers: { "content-type": "image/png; charset=binary" } }),
    );
    stubFetch(fetchMock);

    const result = await fetchRawgImage("https://media.rawg.io/media/a.png", 1024);

    expect(Array.from(result?.bytes ?? [])).toEqual([1, 2, 3]);
    expect(result?.contentType).toBe("image/png");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://media.rawg.io/media/a.png",
      expect.objectContaining({ redirect: "manual" }),
    );
  });

  it("rejects 3xx redirect responses instead of following them", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 301,
        headers: { location: "https://attacker.invalid/a.png" },
      }),
    );
    stubFetch(fetchMock);

    expect(await fetchRawgImage("https://media.rawg.io/a.png", 1024)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not fetch hostile URLs", async () => {
    const fetchMock = vi.fn();
    stubFetch(fetchMock);

    expect(await fetchRawgImage("https://attacker.invalid/a.png", 1024)).toBeNull();
    expect(await fetchRawgImage("http://media.rawg.io/a.png", 1024)).toBeNull();
    expect(await fetchRawgImage("https://media.rawg.io:444/a.png", 1024)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cancels response bodies rejected before streaming", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(8));
      },
      cancel() {
        cancelled = true;
      },
    });
    stubFetch(
      vi.fn().mockResolvedValue(
        new Response(stream, {
          headers: { "content-type": "image/png", "content-length": "100" },
        }),
      ),
    );

    expect(await fetchRawgImage("https://media.rawg.io/a.png", 1)).toBeNull();
    expect(cancelled).toBe(true);
  });

  it("rejects non-images and streamed bodies over the byte limit", async () => {
    stubFetch(
      vi.fn().mockResolvedValue(
        new Response("text", { headers: { "content-type": "text/plain" } }),
      ),
    );
    expect(await fetchRawgImage("https://media.rawg.io/a.txt", 1024)).toBeNull();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(6));
        controller.enqueue(new Uint8Array(6));
        controller.close();
      },
    });
    stubFetch(
      vi.fn().mockResolvedValue(
        new Response(stream, { headers: { "content-type": "image/png" } }),
      ),
    );
    expect(await fetchRawgImage("https://media.rawg.io/huge.png", 10)).toBeNull();
  });
});
