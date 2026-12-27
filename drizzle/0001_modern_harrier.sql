CREATE TABLE `pitches` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`user_id` text NOT NULL,
	`text` text NOT NULL,
	`created_at` integer NOT NULL,
	`edited_at` integer
);
--> statement-breakpoint
CREATE INDEX `pitches_game_idx` ON `pitches` (`game_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `pitches_game_user_idx` ON `pitches` (`game_id`,`user_id`);--> statement-breakpoint
ALTER TABLE `games` ADD `rawg_id` integer;