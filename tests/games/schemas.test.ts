import { describe, expect, it } from "vitest";
import { createGameInputSchema, finishGameInputSchema, listGamesInputSchema, updateGameInputSchema } from "../../src/server/games/schemas";

function parseCreate(input: Record<string, unknown>) {
  return createGameInputSchema.safeParse(input);
}

function parseUpdate(input: Record<string, unknown>) {
  return updateGameInputSchema.safeParse(input);
}

describe("createGameInputSchema", () => {
  it("trims the title and fills the pitch default", () => {
    const result = parseCreate({ title: "  Hades  ", rawgId: 3498 });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual({
      title: "Hades",
      pitch: "",
      rawgId: 3498,
      rawgSlug: null,
      trailerYoutubeId: null,
    });
  });

  it("accepts a valid slug and rejects junk", () => {
    const ok = parseCreate({ title: "Hades", rawgId: 3498, rawgSlug: "hades" });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.rawgSlug).toBe("hades");

    const blank = parseCreate({ title: "Hades", rawgId: 3498, rawgSlug: "" });
    expect(blank.success).toBe(true);
    if (blank.success) expect(blank.data.rawgSlug).toBeNull();

    const nullSlug = parseCreate({ title: "Hades", rawgId: 3498, rawgSlug: null });
    expect(nullSlug.success).toBe(true);
    if (nullSlug.success) expect(nullSlug.data.rawgSlug).toBeNull();

    expect(parseCreate({ title: "Hades", rawgId: 3498, rawgSlug: "Not A Slug!" }).success).toBe(false);
  });

  it("rejects a missing or blank title", () => {
    expect(parseCreate({ rawgId: 3498 }).success).toBe(false);
    expect(parseCreate({ title: "   ", rawgId: 3498 }).success).toBe(false);
  });

  it("requires a positive rawg id", () => {
    expect(parseCreate({ title: "Game" }).success).toBe(false);
    expect(parseCreate({ title: "Game", rawgId: null }).success).toBe(false);
    expect(parseCreate({ title: "Game", rawgId: 0 }).success).toBe(false);
    expect(parseCreate({ title: "Game", rawgId: -3 }).success).toBe(false);
    expect(parseCreate({ title: "Game", rawgId: 3.5 }).success).toBe(false);
    expect(parseCreate({ title: "Game", rawgId: "3498" }).success).toBe(false);

    const ok = parseCreate({ title: "Game", rawgId: 3498 });
    expect(ok.success).toBe(true);
    if (ok.success) expect(ok.data.rawgId).toBe(3498);
  });

  it("keeps the pitch", () => {
    const result = parseCreate({
      title: "Game",
      rawgId: 3498,
      pitch: "A pitch",
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.pitch).toBe("A pitch");
  });

  it("strips legacy client screenshot urls instead of accepting them", () => {
    const result = parseCreate({
      title: "Game",
      rawgId: 3498,
      screenshotUrls: ["https://attacker.invalid/internal-image.jpg"],
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.rawgId).toBe(3498);
    expect(result.data).not.toHaveProperty("screenshotUrls");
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
      const result = parseCreate({ title: "Game", rawgId: 3498, trailer: input });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.trailerYoutubeId).toBe(expected);
    }
  });

  it("clears the trailer for empty input and rejects non-YouTube input", () => {
    const empty = parseCreate({ title: "Game", rawgId: 3498, trailer: "   " });
    expect(empty.success).toBe(true);
    if (empty.success) expect(empty.data.trailerYoutubeId).toBeNull();

    const missing = parseCreate({ title: "Game", rawgId: 3498 });
    expect(missing.success).toBe(true);
    if (missing.success) expect(missing.data.trailerYoutubeId).toBeNull();

    expect(parseCreate({ title: "Game", rawgId: 3498, trailer: "https://example.com/video" }).success).toBe(false);
    expect(parseCreate({ title: "Game", rawgId: 3498, trailer: "not a link" }).success).toBe(false);
    expect(parseCreate({ title: "Game", rawgId: 3498, trailer: "https://youtu.be/too-short" }).success).toBe(false);
  });
});

describe("updateGameInputSchema", () => {
  it("requires an id and applies the same form rules", () => {
    expect(parseUpdate({ title: "Game" }).success).toBe(false);
    const result = parseUpdate({
      id: "g1",
      title: " Updated ",
      trailer: "",
    });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual({
      id: "g1",
      title: "Updated",
      pitch: "",
      trailerYoutubeId: null,
    });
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
      const result = parseUpdate({ id: "g1", title: "Game", trailer: input });
      expect(result.success).toBe(true);
      if (result.success) expect(result.data.trailerYoutubeId).toBe(expected);
    }
  });

  it("clears the trailer for empty input and rejects non-YouTube input", () => {
    const empty = parseUpdate({ id: "g1", title: "Game", trailer: "   " });
    expect(empty.success).toBe(true);
    if (empty.success) expect(empty.data.trailerYoutubeId).toBeNull();

    expect(parseUpdate({ id: "g1", title: "Game", trailer: "https://example.com/video" }).success).toBe(false);
    expect(parseUpdate({ id: "g1", title: "Game", trailer: "not a link" }).success).toBe(false);
    expect(parseUpdate({ id: "g1", title: "Game", trailer: "https://youtu.be/too-short" }).success).toBe(false);
  });
});

describe("finishGameInputSchema", () => {
  it("requires a non-empty gameId and strips legacy stars input", () => {
    expect(finishGameInputSchema.parse({ gameId: "g1" })).toEqual({ gameId: "g1" });
    expect(finishGameInputSchema.safeParse({ gameId: "" }).success).toBe(false);
    const legacy = finishGameInputSchema.safeParse({ gameId: "g1", stars: 4 });
    expect(legacy.success).toBe(true);
    if (legacy.success) expect(legacy.data).not.toHaveProperty("stars");
  });
});

describe("listGamesInputSchema", () => {
  it("accepts an optional status filter and empty input", () => {
    expect(listGamesInputSchema.parse(undefined)).toEqual({});
    expect(listGamesInputSchema.parse({})).toEqual({});
    expect(listGamesInputSchema.parse({ status: "backlog" })).toEqual({ status: "backlog" });
    expect(listGamesInputSchema.parse({ status: "playing" })).toEqual({ status: "playing" });
    expect(listGamesInputSchema.parse({ status: "finished" })).toEqual({ status: "finished" });
    expect(listGamesInputSchema.safeParse({ status: "chosen" }).success).toBe(false);
    expect(listGamesInputSchema.safeParse({ status: "nope" }).success).toBe(false);
  });
});
