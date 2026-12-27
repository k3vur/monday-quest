import { describe, expect, it } from "vitest";
import {
  computeFinishedStats,
  computePlayingDays,
  formatAverageRating,
  formatDaysCount,
  formatIsoDate,
  formatPlayedRange,
  formatPlayingDays,
} from "../../src/components/FinishedStats.ts";

describe("computePlayingDays", () => {
  it("counts whole days between start and finish", () => {
    expect(
      computePlayingDays("2026-11-29T12:00:00.000Z", "2026-12-20T12:00:00.000Z"),
    ).toBe(21);
  });

  it("rounds part-days to the nearest day", () => {
    expect(
      computePlayingDays("2026-12-01T00:00:00.000Z", "2026-12-02T18:00:00.000Z"),
    ).toBe(2);
  });

  it("returns null when a date is missing, invalid or reversed", () => {
    expect(computePlayingDays(null, "2026-12-20T00:00:00.000Z")).toBeNull();
    expect(computePlayingDays("2026-12-01T00:00:00.000Z", null)).toBeNull();
    expect(computePlayingDays("not-a-date", "2026-12-20T00:00:00.000Z")).toBeNull();
    expect(
      computePlayingDays("2026-12-20T00:00:00.000Z", "2026-12-01T00:00:00.000Z"),
    ).toBeNull();
  });
});

describe("computeFinishedStats", () => {
  it("returns empty stats when nothing is finished", () => {
    expect(computeFinishedStats([])).toEqual({
      finishedCount: 0,
      averageRating: null,
      ratingCount: 0,
      playingDays: 0,
      playingDaysGames: 0,
    });
  });

  it("weights the average rating by each game's rating count", () => {
    const stats = computeFinishedStats([
      { startedAt: null, finishedAt: null, ratingAverage: 5, ratingCount: 1 },
      { startedAt: null, finishedAt: null, ratingAverage: 3, ratingCount: 3 },
    ]);
    expect(stats.ratingCount).toBe(4);
    expect(stats.averageRating).toBe(3.5);
  });

  it("rounds the weighted average to two decimals", () => {
    const stats = computeFinishedStats([
      { startedAt: null, finishedAt: null, ratingAverage: 5, ratingCount: 1 },
      { startedAt: null, finishedAt: null, ratingAverage: 4, ratingCount: 2 },
    ]);
    expect(stats.averageRating).toBe(4.33);
  });

  it("ignores games with zero ratings when averaging", () => {
    const stats = computeFinishedStats([
      { startedAt: null, finishedAt: null, ratingAverage: 0, ratingCount: 0 },
      { startedAt: null, finishedAt: null, ratingAverage: 4, ratingCount: 2 },
    ]);
    expect(stats.averageRating).toBe(4);
    expect(stats.ratingCount).toBe(2);
  });

  it("sums playing days across games with dates and skips the rest", () => {
    const stats = computeFinishedStats([
      {
        startedAt: "2026-11-01T00:00:00.000Z",
        finishedAt: "2026-11-11T00:00:00.000Z",
        ratingAverage: 0,
        ratingCount: 0,
      },
      {
        startedAt: "2026-11-20T00:00:00.000Z",
        finishedAt: "2026-12-02T00:00:00.000Z",
        ratingAverage: 0,
        ratingCount: 0,
      },
      {
        startedAt: null,
        finishedAt: "2026-12-05T00:00:00.000Z",
        ratingAverage: 0,
        ratingCount: 0,
      },
    ]);
    expect(stats.finishedCount).toBe(3);
    expect(stats.playingDays).toBe(22);
    expect(stats.playingDaysGames).toBe(2);
  });
});

describe("finished formatting", () => {
  it("formats average ratings", () => {
    expect(formatAverageRating(null)).toBe("—");
    expect(formatAverageRating(4)).toBe("4.0");
    expect(formatAverageRating(4.5)).toBe("4.5");
    expect(formatAverageRating(4.33)).toBe("4.3");
  });

  it("formats day counts", () => {
    expect(formatDaysCount(0)).toBe("Less than a day");
    expect(formatDaysCount(1)).toBe("1 day");
    expect(formatDaysCount(23)).toBe("23 days");
  });

  it("formats the humanized playing-days summary", () => {
    expect(formatPlayingDays(23, 4)).toBe("23 days across 4 games");
    expect(formatPlayingDays(1, 1)).toBe("1 day across 1 game");
    expect(formatPlayingDays(0, 2)).toBe("Less than a day across 2 games");
  });

  it("formats ISO dates and played ranges", () => {
    expect(formatIsoDate("2026-11-29T12:34:56.000Z")).toBe("2026-11-29");
    expect(formatIsoDate(null)).toBeNull();
    expect(formatIsoDate("nope")).toBeNull();
    expect(
      formatPlayedRange("2026-11-29T00:00:00.000Z", "2026-12-20T00:00:00.000Z"),
    ).toBe("Played 2026-11-29 → 2026-12-20");
    expect(formatPlayedRange(null, "2026-12-20T00:00:00.000Z")).toBe(
      "Finished 2026-12-20",
    );
    expect(formatPlayedRange("2026-11-29T00:00:00.000Z", null)).toBe(
      "Started 2026-11-29",
    );
    expect(formatPlayedRange(null, null)).toBe("No dates recorded");
  });
});
