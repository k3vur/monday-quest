CREATE TABLE `votes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`game_id` text NOT NULL,
	`round_id` text NOT NULL,
	`level` text NOT NULL,
	`cast_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `votes_member_game_round_idx` ON `votes` (`user_id`,`game_id`,`round_id`);--> statement-breakpoint
CREATE INDEX `votes_game_round_idx` ON `votes` (`game_id`,`round_id`);--> statement-breakpoint
DROP TABLE `casts`;--> statement-breakpoint
ALTER TABLE `games` ADD `heat` integer DEFAULT 0 NOT NULL;