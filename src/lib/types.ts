export type GameStatus = "backlog" | "chosen" | "playing" | "finished";

export interface GameSummary {
  id: string; title: string;
  status: GameStatus; pitch: string; trailerYoutubeId: string | null;
  createdAt: string;          // ISO — when the game was added
  rawgSlug: string | null;    // RAWG web page slug, for external links
  score: number;            // active cast points summed
  myPoints: number;         // my active cast points on it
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
  casters: { userId: string; name: string; points: number }[];
  myCasts: { id: string; points: number; castAt: string }[];
  flaggers: string[]; // user names, in flag order
  ratings: { average: number; mine: number | null; count: number };
  pitches: { id: string; text: string; authorName: string; mine: boolean; createdAt: string }[];
}

export interface SwipeCard extends GameSummary {
  screenshots: { id: string; url: string; thumbUrl: string; caption: string }[];
}
