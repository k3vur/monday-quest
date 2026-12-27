import { afterEach, describe, expect, it, vi } from "vitest";
import { rawgApiKey, searchRawgGames } from "../../src/server/rawg/service";

const CONFIGURED_MESSAGE =
  "RAWG search is not configured. Set RAWG_API_KEY in the server environment.";
const UNAVAILABLE_MESSAGE = "RAWG search is unavailable right now. Try again in a moment.";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(fn: typeof fetch): void {
  vi.stubGlobal("fetch", fn);
}

describe("rawgApiKey", () => {
  it("returns null when unset or blank", () => {
    const prev = process.env.RAWG_API_KEY;
    try {
      delete process.env.RAWG_API_KEY;
      expect(rawgApiKey()).toBeNull();
      process.env.RAWG_API_KEY = "   ";
      expect(rawgApiKey()).toBeNull();
    } finally {
      if (prev === undefined) delete process.env.RAWG_API_KEY;
      else process.env.RAWG_API_KEY = prev;
    }
  });

  it("trims a configured key", () => {
    const prev = process.env.RAWG_API_KEY;
    try {
      process.env.RAWG_API_KEY = "  abc123  ";
      expect(rawgApiKey()).toBe("abc123");
    } finally {
      if (prev === undefined) delete process.env.RAWG_API_KEY;
      else process.env.RAWG_API_KEY = prev;
    }
  });
});

describe("searchRawgGames", () => {
  it("throws a configuration error when the API key is missing", async () => {
    const prev = process.env.RAWG_API_KEY;
    try {
      delete process.env.RAWG_API_KEY;
      await expect(searchRawgGames("witcher")).rejects.toThrow(CONFIGURED_MESSAGE);
    } finally {
      if (prev === undefined) delete process.env.RAWG_API_KEY;
      else process.env.RAWG_API_KEY = prev;
    }
  });

  it("normalizes a RAWG response into RawgGameResult", async () => {
    process.env.RAWG_API_KEY = "test-key";
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          count: 2,
          results: [
            {
              id: 3498,
              name: "Grand Theft Auto V",
              released: "2013-09-17",
              background_image: "https://media.rawg.io/media/games/20a/cover.jpg",
              short_screenshots: [
                { id: -1, image: "https://media.rawg.io/media/games/20a/s1.jpg" },
                { id: -2, image: "https://media.rawg.io/media/games/20a/s2.jpg" },
                { id: -3, image: "https://media.rawg.io/media/games/20a/s1.jpg" },
                { id: -4, image: "http://media.rawg.io/media/games/20a/s3.jpg" },
                { id: -5, image: "https://media.rawg.io/media/games/20a/s4.jpg" },
                { id: -6, image: "https://media.rawg.io/media/games/20a/s5.jpg" },
                { id: -7, image: "https://media.rawg.io/media/games/20a/s6.jpg" },
                { id: -8, image: "https://media.rawg.io/media/games/20a/s7.jpg" },
              ],
              platforms: [
                { platform: { id: 4, name: "PC", slug: "pc" } },
                { platform: { id: 18, name: "PlayStation 4", slug: "playstation4" } },
                { platform: { id: 4, name: "PC", slug: "pc" } },
                { platform: { id: 1, name: "Xbox One", slug: "xbox-one" } },
                { platform: { id: 7, name: "Nintendo Switch", slug: "nintendo-switch" } },
                { platform: { id: 3, name: "iOS", slug: "ios" } },
                { platform: { id: 21, name: "Android", slug: "android" } },
              ],
            },
            {
              id: 32,
              name: "The Witcher 3: Wild Hunt",
              released: null,
              background_image: null,
              short_screenshots: [],
              platforms: [],
            },
          ],
        }),
        { status: 200 },
      ),
    );
    stubFetch(fetchMock);

    const results = await searchRawgGames("gta");

    expect(results).toHaveLength(2);

    expect(results[0]).toEqual({
      rawgId: 3498,
      title: "Grand Theft Auto V",
      released: "2013-09-17",
      coverUrl: "https://media.rawg.io/media/games/20a/cover.jpg",
      screenshotUrls: [
        "https://media.rawg.io/media/games/20a/s1.jpg",
        "https://media.rawg.io/media/games/20a/s2.jpg",
        "https://media.rawg.io/media/games/20a/s4.jpg",
        "https://media.rawg.io/media/games/20a/s5.jpg",
        "https://media.rawg.io/media/games/20a/s6.jpg",
        "https://media.rawg.io/media/games/20a/s7.jpg",
      ],
      platforms: ["PC", "PlayStation 4", "Xbox One", "Nintendo Switch"],
    });

    expect(results[1]).toEqual({
      rawgId: 32,
      title: "The Witcher 3: Wild Hunt",
      released: null,
      coverUrl: null,
      screenshotUrls: [],
      platforms: [],
    });
  });

  it("requests the games endpoint with search, key and page_size", async () => {
    process.env.RAWG_API_KEY = "test-key";
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ results: [] }), { status: 200 }));
    stubFetch(fetchMock);

    await searchRawgGames("hollow knight");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [urlArg] = fetchMock.mock.calls[0];
    const url = String(urlArg);
    expect(url).toContain("https://api.rawg.io/api/games");
    expect(url).toContain("search=hollow+knight");
    expect(url).toContain("key=test-key");
    expect(url).toContain("page_size=8");
  });

  it("throws the friendly message on a non-200 response", async () => {
    process.env.RAWG_API_KEY = "test-key";
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response("nope", { status: 429 }));
    stubFetch(fetchMock);

    await expect(searchRawgGames("witcher")).rejects.toThrow(UNAVAILABLE_MESSAGE);
  });

  it("throws the friendly message when fetch rejects", async () => {
    process.env.RAWG_API_KEY = "test-key";
    const fetchMock = vi.fn().mockRejectedValue(new Error("network down"));
    stubFetch(fetchMock);

    await expect(searchRawgGames("witcher")).rejects.toThrow(UNAVAILABLE_MESSAGE);
  });
});
