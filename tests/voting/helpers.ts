import type { DB } from "../../src/server/db/client";
import {
  casts,
  games,
  rounds,
  screenshots,
  users,
  vetoes,
} from "../../src/server/db/schema";

export const BASE_TIME = new Date("2026-01-10T12:00:00Z");

export function atMinutes(minutes: number): Date {
  return new Date(BASE_TIME.getTime() + minutes * 60_000);
}

export function createUser(
  db: DB,
  id: string,
  name: string = id,
  isAdmin = false,
): void {
  db.insert(users)
    .values({ id, name, isAdmin, inviteTokenId: null, createdAt: atMinutes(0) })
    .run();
}

export function createGame(
  db: DB,
  id: string,
  options: {
    title?: string;
    status?: "backlog" | "chosen" | "playing" | "finished";
    createdAt?: Date;
    platform?: string;
    pitch?: string;
    trailerYoutubeId?: string | null;
  } = {},
): void {
  db.insert(games)
    .values({
      id,
      title: options.title ?? id,
      platform: options.platform ?? "",
      status: options.status ?? "backlog",
      pitch: options.pitch ?? "",
      trailerYoutubeId: options.trailerYoutubeId ?? null,
      createdBy: "admin",
      createdAt: options.createdAt ?? atMinutes(0),
    })
    .run();
}

export function createRound(
  db: DB,
  id: string,
  status: "open" | "picking" | "done" = "open",
  options: { standingsJson?: string | null; openedAt?: Date } = {},
): void {
  db.insert(rounds)
    .values({
      id,
      status,
      standingsJson: options.standingsJson ?? null,
      openedAt: options.openedAt ?? atMinutes(0),
    })
    .run();
}

export function insertCast(
  db: DB,
  options: {
    id: string;
    userId: string;
    gameId: string;
    roundId: string;
    points: number;
    carried?: boolean;
    status?: "active" | "revoked" | "consumed";
    castAt?: Date;
  },
): void {
  db.insert(casts)
    .values({
      id: options.id,
      userId: options.userId,
      gameId: options.gameId,
      roundId: options.roundId,
      points: options.points,
      carried: options.carried ?? false,
      status: options.status ?? "active",
      castAt: options.castAt ?? atMinutes(0),
    })
    .run();
}

export function insertFlag(db: DB, gameId: string, userId: string): void {
  db.insert(vetoes)
    .values({ gameId, userId, createdAt: atMinutes(0) })
    .run();
}

export function insertScreenshot(
  db: DB,
  options: {
    id: string;
    gameId: string;
    filename: string;
    caption?: string;
    createdAt?: Date;
  },
): void {
  db.insert(screenshots)
    .values({
      id: options.id,
      gameId: options.gameId,
      filename: options.filename,
      caption: options.caption ?? "",
      uploadedBy: "admin",
      createdAt: options.createdAt ?? atMinutes(0),
    })
    .run();
}
