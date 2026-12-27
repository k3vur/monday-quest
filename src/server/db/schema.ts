import { sqliteTable, text, integer, boolean, primaryKey, index, uniqueIndex } from "drizzle-orm/sqlite-core";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(), // nanoid
  name: text("name").notNull(),
  isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
  sessionVersion: integer("session_version").notNull().default(0),
  inviteTokenId: text("invite_token_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const inviteTokens = sqliteTable("invite_tokens", {
  id: text("id").primaryKey(), // nanoid; the token itself
  createdBy: text("created_by").notNull(),
  usedBy: text("used_by"),
  // when set, the link re-logs-in this existing user instead of creating a new one
  reservedFor: text("reserved_for"),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const games = sqliteTable("games", {
  id: text("id").primaryKey(), // nanoid
  title: text("title").notNull(),
  platform: text("platform").notNull().default(""),
  minPlayers: integer("min_players"),
  maxPlayers: integer("max_players"),
  status: text("status", { enum: ["backlog", "chosen", "playing", "finished"] })
    .notNull()
    .default("backlog"),
  pitch: text("pitch").notNull().default(""),
  trailerYoutubeId: text("trailer_youtube_id"),
  coverUrl: text("cover_url"),
  rawgId: integer("rawg_id"),
  startedAt: integer("started_at", { mode: "timestamp_ms" }),
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const screenshots = sqliteTable(
  "screenshots",
  {
    id: text("id").primaryKey(), // nanoid
    gameId: text("game_id").notNull(),
    filename: text("filename").notNull(), // "<ulid>.webp" under data/media/<gameId>/
    caption: text("caption").notNull().default(""),
    uploadedBy: text("uploaded_by").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [index("screenshots_game_idx").on(t.gameId)],
);

export const rounds = sqliteTable("rounds", {
  id: text("id").primaryKey(), // nanoid
  status: text("status", { enum: ["open", "picking", "done"] }).notNull()
    .default("open"),
  closedReason: text("closed_reason", { enum: ["finish", "forced"] }),
  // standings snapshot at close: JSON array of { gameId, score, flagCount }
  // sorted by score desc (ties by earlier createdAt)
  standingsJson: text("standings_json"),
  winnerGameId: text("winner_game_id"), // set by confirmPick; "done" with a
  // null winner only occurs when the backlog was empty at picking time
  triggeredBy: text("triggered_by"), // admin id, for forced closes only
  openedAt: integer("opened_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  closedAt: integer("closed_at", { mode: "timestamp_ms" }),
});

export const casts = sqliteTable(
  "casts",
  {
    id: text("id").primaryKey(), // nanoid
    userId: text("user_id").notNull(),
    gameId: text("game_id").notNull(),
    roundId: text("round_id").notNull(),
    points: integer("points").notNull(),
    carried: boolean("carried").notNull().default(false),
    status: text("status", { enum: ["active", "revoked", "consumed"] }).notNull()
      .default("active"),
    castAt: integer("cast_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
    consumedAt: integer("consumed_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("casts_game_status_idx").on(t.gameId, t.status),
    index("casts_user_round_idx").on(t.userId, t.roundId),
  ],
);

export const vetoes = sqliteTable(
  "vetoes",
  {
    gameId: text("game_id").notNull(),
    userId: text("user_id").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.userId] })],
);

export const swipes = sqliteTable(
  "swipes",
  {
    gameId: text("game_id").notNull(),
    userId: text("user_id").notNull(),
    liked: boolean("liked").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.userId] })],
);

export const pitches = sqliteTable(
  "pitches",
  {
    id: text("id").primaryKey(), // nanoid
    gameId: text("game_id").notNull(),
    userId: text("user_id").notNull(),
    text: text("text").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
    editedAt: integer("edited_at", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("pitches_game_idx").on(t.gameId),
    uniqueIndex("pitches_game_user_idx").on(t.gameId, t.userId),
  ],
);

export const gameRatings = sqliteTable(
  "game_ratings",
  {
    gameId: text("game_id").notNull(),
    userId: text("user_id").notNull(),
    stars: integer("stars").notNull(), // 1..5
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => [primaryKey({ columns: [t.gameId, t.userId] })],
);
