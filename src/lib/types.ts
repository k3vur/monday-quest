export type GameStatus = "backlog" | "playing" | "finished";

export interface GameSummary {
  id: string; title: string;
  status: GameStatus; pitch: string; trailerYoutubeId: string | null;
  createdAt: string;          // ISO — when the game was added
  rawgSlug: string | null;    // RAWG web page slug, for external links
  score: number;            // LOVE_WEIGHT*loves + oks + heat
  loves: number;            // love votes on it this round
  oks: number;              // ok votes on it this round
  heat: number;             // warmth carried from past rounds
  myVote: "ok" | "love" | null; // my vote on it this round
  myFlag: boolean;          // I flagged this game
  flagCount: number;        // active flags on this game
  blocked: boolean;         // flagCount >= NOPE_BLOCK_THRESHOLD
  screenshotCount: number;
  coverThumb: string | null; // cover image URL of first screenshot (full image; legacy thumb URL paths map to it)
}

export interface GameDetail extends GameSummary {
  startedAt: string | null; finishedAt: string | null;
  createdBy: string; createdById: string;
  screenshots: { id: string; url: string; thumbUrl: string; caption: string }[];
  voters: { userId: string; name: string; level: "ok" | "love" }[];
  flaggers: string[]; // user names, in flag order
  pitches: { id: string; text: string; authorName: string; mine: boolean; createdAt: string }[];
}

export interface SwipeCard extends GameSummary {
  screenshots: { id: string; url: string; thumbUrl: string; caption: string }[];
}

export const SWIPE_DECISIONS = ["like", "pass", "love", "nope"] as const;
export type SwipeDecision = (typeof SWIPE_DECISIONS)[number];
