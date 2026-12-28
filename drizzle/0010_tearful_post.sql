DROP TABLE `game_ratings`;
--> statement-breakpoint
-- Data migration: the "chosen" state is gone — confirming a pick now moves a
-- game straight from backlog to playing. Fold any legacy chosen rows into the
-- new flow: a chosen game with no playing game becomes playing (startedAt
-- falls back to decidedAt when it was never started); the guarded statement
-- must run first because games_single_playing_idx allows only one playing
-- game. Any leftover chosen row that coexisted with a playing game (an old
-- admin "pick now") returns to the backlog.
UPDATE `games` SET `status` = 'playing', `started_at` = COALESCE(`started_at`, `decided_at`) WHERE `status` = 'chosen' AND NOT EXISTS (SELECT 1 FROM `games` WHERE `status` = 'playing');--> statement-breakpoint
UPDATE `games` SET `status` = 'backlog' WHERE `status` = 'chosen';
