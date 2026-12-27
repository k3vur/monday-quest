CREATE TABLE `casts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`game_id` text NOT NULL,
	`round_id` text NOT NULL,
	`points` integer NOT NULL,
	`carried` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`cast_at` integer NOT NULL,
	`revoked_at` integer,
	`consumed_at` integer
);
--> statement-breakpoint
CREATE INDEX `casts_game_status_idx` ON `casts` (`game_id`,`status`);--> statement-breakpoint
CREATE INDEX `casts_user_round_idx` ON `casts` (`user_id`,`round_id`);--> statement-breakpoint
CREATE TABLE `game_ratings` (
	`game_id` text NOT NULL,
	`user_id` text NOT NULL,
	`stars` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`game_id`, `user_id`)
);
--> statement-breakpoint
CREATE TABLE `games` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`platform` text DEFAULT '' NOT NULL,
	`min_players` integer,
	`max_players` integer,
	`status` text DEFAULT 'backlog' NOT NULL,
	`pitch` text DEFAULT '' NOT NULL,
	`trailer_youtube_id` text,
	`cover_url` text,
	`started_at` integer,
	`finished_at` integer,
	`decided_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `invite_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`created_by` text NOT NULL,
	`used_by` text,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `rounds` (
	`id` text PRIMARY KEY NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`closed_reason` text,
	`standings_json` text,
	`winner_game_id` text,
	`triggered_by` text,
	`opened_at` integer NOT NULL,
	`closed_at` integer
);
--> statement-breakpoint
CREATE TABLE `screenshots` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`filename` text NOT NULL,
	`caption` text DEFAULT '' NOT NULL,
	`uploaded_by` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `screenshots_game_idx` ON `screenshots` (`game_id`);--> statement-breakpoint
CREATE TABLE `swipes` (
	`game_id` text NOT NULL,
	`user_id` text NOT NULL,
	`liked` integer NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`game_id`, `user_id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`is_admin` integer DEFAULT false NOT NULL,
	`invite_token_id` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `vetoes` (
	`game_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`game_id`, `user_id`)
);
