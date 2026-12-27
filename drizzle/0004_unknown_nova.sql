CREATE TABLE `app_counters` (
	`name` text PRIMARY KEY NOT NULL,
	`value` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `rate_windows` (
	`bucket` text NOT NULL,
	`key` text NOT NULL,
	`window_start` integer NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`bucket`, `key`, `window_start`)
);
--> statement-breakpoint
ALTER TABLE `screenshots` ADD `content_type` text DEFAULT 'image/webp' NOT NULL;--> statement-breakpoint
ALTER TABLE `screenshots` ADD `bytes` integer;