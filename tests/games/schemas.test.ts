import { describe, expect, it } from "vitest";
import { createGameInputSchema, listGamesInputSchema, rateGameInputSchema, updateGameInputSchema } from "../../src/server/games/schemas";

function parseCreate(input: Record<string, unknown>) {
  return createGameInputSchema.safeParse(input);
}

describe("createGameInputSchema", () => {
  it("trims the title and fills defaults", () => {
    const result = parseCreate({ title: "  Hades  " });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual({
      title: "Hades",
      platform: "",
      minPlayers: null,
      maxPlayers: null,
      pitch: "",
      trailerYoutubeId: null,
      rawgId: null,
      screenshotUrls: [],
    });
  });

  it("rejects a missing or blank title", () => {
    expect(parseCreate({}).success).toBe(false);
    expect(parseCreate({ title: "   " }).success).toBe(false);
  });

  it("parses YouTube trailer links and ids", () => {
    const cases: [string, string][] = [
      ["https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
      ["https://youtu.be/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
      ["https://www.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
      ["https://www.youtube.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
      ["dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ];
    for (const [input, expected] of cases) {
      const result = parseCreate({ title: "Game", trailer: input });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.trailerYoutubeId).toBe(expected);
    }
  });

  it("clears the trailer for empty input and rejects non-YouTube input", () => {
    const empty = parseCreate({ title: "Game", trailer: "   " });
    expect(empty.success).toBe(true);
    if (empty.success) expect(empty.data.trailerYoutubeId).toBeNull();

    expect(parseCreate({ title: "Game", trailer: "https://example.com/video" }).success).toBe(false);
    expect(parseCreate({ title: "Game", trailer: "not a link" }).success).toBe(false);
    expect(parseCreate({ title: "Game", trailer: "https://youtu.be/too-short" }).success).toBe(false);
  });

  it("validates player counts", () => {
    const ok = parseCreate({ title: "Game", minPlayers: 2, maxPlayers: 4 });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.minPlayers).toBe(2);
      expect(ok.data.maxPlayers).toBe(4);
    }

    expect(parseCreate({ title: "Game", minPlayers: 4, maxPlayers: 4 }).success).toBe(true);
    expect(parseCreate({ title: "Game", minPlayers: 2 }).success).toBe(true);
    expect(parseCreate({ title: "Game", maxPlayers: 4 }).success).toBe(true);

    expect(parseCreate({ title: "Game", minPlayers: 4, maxPlayers: 2 }).success).toBe(false);
    expect(parseCreate({ title: "Game", minPlayers: 0 }).success).toBe(false);
    expect(parseCreate({ title: "Game", maxPlayers: 1.5 }).success).toBe(false);
    expect(parseCreate({ title: "Game", minPlayers: "2" }).success).toBe(false);
  });

  it("keeps platform and pitch", () => {
    const result = parseCreate({
      title: "Game",
      platform: "  PC / Switch ",
      pitch: "A pitch",
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.platform).toBe("PC / Switch");
    expect(result.data.pitch).toBe("A pitch");
  });

  it("accepts an optional positive rawg id, defaulting to null", () => {
    const withId = parseCreate({ title: "Game", rawgId: 3498 });
    expect(withId.success).toBe(true);
    if (withId.success) expect(withId.data.rawgId).toBe(3498);

    const withNull = parseCreate({ title: "Game", rawgId: null });
    expect(withNull.success).toBe(true);
    if (withNull.success) expect(withNull.data.rawgId).toBeNull();

    expect(parseCreate({ title: "Game", rawgId: 0 }).success).toBe(false);
    expect(parseCreate({ title: "Game", rawgId: -3 }).success).toBe(false);
    expect(parseCreate({ title: "Game", rawgId: 3.5 }).success).toBe(false);
    expect(parseCreate({ title: "Game", rawgId: "3498" }).success).toBe(false);
  });

  it("accepts up to 6 https screenshot urls, defaulting to an empty list", () => {
    const ok = parseCreate({
      title: "Game",
      screenshotUrls: ["https://media.rawg.io/media/a.jpg", "https://media.rawg.io/media/b.jpg"],
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.screenshotUrls).toEqual([
        "https://media.rawg.io/media/a.jpg",
        "https://media.rawg.io/media/b.jpg",
      ]);
    }

    const none = parseCreate({ title: "Game" });
    expect(none.success).toBe(true);
    if (none.success) expect(none.data.screenshotUrls).toEqual([]);

    expect(
      parseCreate({ title: "Game", screenshotUrls: ["http://media.rawg.io/media/a.jpg"] }).success,
    ).toBe(false);
    expect(
      parseCreate({ title: "Game", screenshotUrls: ["not a url"] }).success,
    ).toBe(false);
    expect(
      parseCreate({
        title: "Game",
        screenshotUrls: Array.from({ length: 7 }, (_, i) => `https://media.rawg.io/media/${i}.jpg`),
      }).success,
    ).toBe(false);
  });
});

describe("updateGameInputSchema", () => {
  it("requires an id and applies the same form rules", () => {
    expect(updateGameInputSchema.safeParse({ title: "Game" }).success).toBe(false);
    const result = updateGameInputSchema.safeParse({
      id: "g1",
      title: " Updated ",
      trailer: "",
      minPlayers: 1,
      maxPlayers: 3,
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual({
      id: "g1",
      title: "Updated",
      platform: "",
      minPlayers: 1,
      maxPlayers: 3,
      pitch: "",
      trailerYoutubeId: null,
    });
    expect(
      updateGameInputSchema.safeParse({ id: "g1", title: "Game", minPlayers: 5, maxPlayers: 2 }).success,
    ).toBe(false);
  });
});

describe("rateGameInputSchema", () => {
  it("requires whole stars from 1 to 5", () => {
    expect(rateGameInputSchema.safeParse({ gameId: "g1", stars: 1 }).success).toBe(true);
    expect(rateGameInputSchema.safeParse({ gameId: "g1", stars: 5 }).success).toBe(true);
    expect(rateGameInputSchema.safeParse({ gameId: "g1", stars: 0 }).success).toBe(false);
    expect(rateGameInputSchema.safeParse({ gameId: "g1", stars: 6 }).success).toBe(false);
    expect(rateGameInputSchema.safeParse({ gameId: "g1", stars: 2.5 }).success).toBe(false);
    expect(rateGameInputSchema.safeParse({ gameId: "", stars: 3 }).success).toBe(false);
  });
});

describe("listGamesInputSchema", () => {
  it("accepts an optional status filter and empty input", () => {
    expect(listGamesInputSchema.parse(undefined)).toEqual({});
    expect(listGamesInputSchema.parse({})).toEqual({});
    expect(listGamesInputSchema.parse({ status: "backlog" })).toEqual({ status: "backlog" });
    expect(listGamesInputSchema.safeParse({ status: "nope" }).success).toBe(false);
  });
});
