import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { lookup } from "node:dns/promises";
import {
  assertPublicRawgMediaHost,
  fetchRawgImage,
  getRawgGameImageUrls,
  isPublicIpAddress,
  normalizeRawgImageUrl,
  rawgApiKey,
  searchRawgGames,
} from "../../src/server/rawg/service";

const CONFIGURED_MESSAGE =
  "RAWG search is not configured. Set RAWG_API_KEY in the server environment.";
const UNAVAILABLE_MESSAGE = "RAWG search is unavailable right now. Try again in a moment.";
const publicLookup = (async () => [
  { address: "93.184.216.34", family: 4 },
]) as unknown as typeof lookup;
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
        released: "2013-09-17",
        coverUrl: "https://media.rawg.io/media/games/20a/cover.jpg",
        platforms: ["PC", "PlayStation 4", "Xbox One", "Nintendo Switch"],
      },
      {
        rawgId: 32,
        title: "The Witcher 3: Wild Hunt",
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
    expect(options).toMatchObject({ redirect: "error" });
  });

  it("uses a friendly error for HTTP, network, and schema failures", async () => {
    stubFetch(vi.fn().mockResolvedValue(new Response("nope", { status: 429 })));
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

describe("RAWG image URL and network safety", () => {
  it("accepts only HTTPS media.rawg.io URLs without credentials or custom ports", () => {
    expect(normalizeRawgImageUrl("https://media.rawg.io/media/a.jpg")).toBe(
      "https://media.rawg.io/media/a.jpg",
    );
    expect(normalizeRawgImageUrl("http://media.rawg.io/media/a.jpg")).toBeNull();
    expect(normalizeRawgImageUrl("https://attacker.invalid/a.jpg")).toBeNull();
    expect(normalizeRawgImageUrl("https://media.rawg.io:444/a.jpg")).toBeNull();
    expect(normalizeRawgImageUrl("https://user@media.rawg.io/a.jpg")).toBeNull();
  });

  it("distinguishes public addresses from private and special-use addresses", () => {
    expect(isPublicIpAddress("93.184.216.34")).toBe(true);
    expect(isPublicIpAddress("127.0.0.1")).toBe(false);
    expect(isPublicIpAddress("10.0.0.1")).toBe(false);
    expect(isPublicIpAddress("169.254.169.254")).toBe(false);
    expect(isPublicIpAddress("172.16.0.1")).toBe(false);
    expect(isPublicIpAddress("192.168.1.1")).toBe(false);
    expect(isPublicIpAddress("::1")).toBe(false);
    expect(isPublicIpAddress("fc00::1")).toBe(false);
    expect(isPublicIpAddress("2001:db8::1")).toBe(false);
    expect(isPublicIpAddress("2001:0db8::1")).toBe(false);
    expect(isPublicIpAddress("2001::1")).toBe(false);
    expect(isPublicIpAddress("2002::1")).toBe(false);
    expect(isPublicIpAddress("3fff::1")).toBe(false);
    expect(isPublicIpAddress("5f00::1")).toBe(false);
    expect(isPublicIpAddress("2001:4860:4860::8888")).toBe(true);
    expect(isPublicIpAddress("2606:4700:4700::1111")).toBe(true);
  });

  it("rejects a RAWG media DNS answer containing a private address", async () => {
    const privateLookup = (async () => [
      { address: "127.0.0.1", family: 4 },
    ]) as unknown as typeof lookup;
    await expect(assertPublicRawgMediaHost(privateLookup)).rejects.toThrow(/safety/);
    await expect(assertPublicRawgMediaHost(publicLookup)).resolves.toBeUndefined();
  });

  it("fetches an allowed image with redirects disabled", async () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(bytes, { headers: { "content-type": "image/png" } }),
    );
    stubFetch(fetchMock);

    const result = await fetchRawgImage(
      "https://media.rawg.io/media/a.png",
      1024,
      { lookupFn: publicLookup },
    );

    expect(result?.toString("hex")).toBe("010203");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://media.rawg.io/media/a.png",
      expect.objectContaining({ redirect: "error" }),
    );
  });

  it("does not fetch hostile URLs or private DNS results", async () => {
    const fetchMock = vi.fn();
    stubFetch(fetchMock);
    const privateLookup = (async () => [
      { address: "10.0.0.1", family: 4 },
    ]) as unknown as typeof lookup;

    expect(
      await fetchRawgImage("https://attacker.invalid/a.png", 1024, {
        lookupFn: publicLookup,
      }),
    ).toBeNull();
    expect(
      await fetchRawgImage("https://media.rawg.io/a.png", 1024, {
        lookupFn: privateLookup,
      }),
    ).toBeNull();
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

    expect(
      await fetchRawgImage("https://media.rawg.io/a.png", 1, {
        lookupFn: publicLookup,
      }),
    ).toBeNull();
    expect(cancelled).toBe(true);
  });

  it("rejects non-images and streamed bodies over the byte limit", async () => {
    stubFetch(
      vi.fn().mockResolvedValue(
        new Response("text", { headers: { "content-type": "text/plain" } }),
      ),
    );
    expect(
      await fetchRawgImage("https://media.rawg.io/a.txt", 1024, {
        lookupFn: publicLookup,
      }),
    ).toBeNull();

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
    expect(
      await fetchRawgImage("https://media.rawg.io/huge.png", 10, {
        lookupFn: publicLookup,
      }),
    ).toBeNull();
  });
});
