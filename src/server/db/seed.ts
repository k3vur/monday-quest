import { count } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { INVITE_TTL_DAYS } from "../../lib/config.ts";
import { newId } from "../../lib/ids.ts";
import { casts, gameRatings, games, inviteTokens, rounds, users, vetoes } from "./schema.ts";
import type { DB } from "./client.ts";
import type * as schema from "./schema.ts";
import { getDb } from "./client.ts";
import { clearInviteFile, writeInviteFile } from "../auth/inviteFile.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEMO_INVITE_FILENAME = "demo-invite.txt";

function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

export interface SeedResult {
  inviteTokenId: string;
}

export interface SeedHooks {
  onInviteToken?: (token: string) => void;
}

export async function seed(
  db: DB,
  now: Date = new Date(),
  hooks: SeedHooks = {},
): Promise<SeedResult> {
  const existing = (await db.select({ total: count() }).from(users).get())?.total ?? 0;
  if (existing > 0) {
    throw new Error("Database already has users; refusing to seed.");
  }

  return await (db as unknown as BetterSQLite3Database<typeof schema>).transaction((tx) => {
    const adminId = newId();
    const memberId = newId();

    tx.insert(users)
      .values([
        { id: adminId, name: "Alex", isAdmin: true, inviteTokenId: null, createdAt: daysAgo(now, 60) },
        { id: memberId, name: "Sam", isAdmin: false, inviteTokenId: null, createdAt: daysAgo(now, 45) },
      ])
      .run();

    const finishedId = newId();
    const playingId = newId();
    const hadesId = newId();
    const balatroId = newId();
    const splitId = newId();
    const bluePrinceId = newId();
    const liesOfPId = newId();

    tx.insert(games)
      .values([
        {
          id: finishedId,
          title: "Hollow Knight",
          platform: "PC / Switch",
          minPlayers: 1,
          maxPlayers: 1,
          status: "finished",
          pitch: "A hand-drawn metroidvania with tight combat and a huge, melancholy world to get lost in.",
          trailerYoutubeId: null,
          coverUrl: null,
          createdAt: daysAgo(now, 42),
          decidedAt: daysAgo(now, 30),
          startedAt: daysAgo(now, 28),
          finishedAt: daysAgo(now, 7),
          createdBy: adminId,
        },
        {
          id: playingId,
          title: "Elden Ring",
          platform: "PC / PS5",
          minPlayers: 1,
          maxPlayers: 3,
          status: "playing",
          pitch: "Open-world Souls game. We are currently dying repeatedly in the Lands Between.",
          trailerYoutubeId: null,
          coverUrl: null,
          createdAt: daysAgo(now, 35),
          decidedAt: daysAgo(now, 12),
          startedAt: daysAgo(now, 10),
          finishedAt: null,
          createdBy: memberId,
        },
        {
          id: hadesId,
          title: "Hades II",
          platform: "PC",
          minPlayers: 1,
          maxPlayers: 1,
          status: "backlog",
          pitch: "Fast roguelike action with a great cast and a soundtrack that slaps.",
          trailerYoutubeId: null,
          coverUrl: null,
          createdAt: daysAgo(now, 20),
          createdBy: memberId,
        },
        {
          id: balatroId,
          title: "Balatro",
          platform: "PC / Switch",
          minPlayers: 1,
          maxPlayers: 1,
          status: "backlog",
          pitch: "Poker roguelike deckbuilder. Dangerously easy to lose an evening to.",
          trailerYoutubeId: null,
          coverUrl: null,
          createdAt: daysAgo(now, 18),
          createdBy: adminId,
        },
        {
          id: splitId,
          title: "Split Fiction",
          platform: "PC / PS5 / Xbox",
          minPlayers: 2,
          maxPlayers: 2,
          status: "backlog",
          pitch: "Co-op only adventure from the It Takes Two studio. Perfect couch game.",
          trailerYoutubeId: null,
          coverUrl: null,
          createdAt: daysAgo(now, 15),
          createdBy: adminId,
        },
        {
          id: bluePrinceId,
          title: "Blue Prince",
          platform: "PC",
          minPlayers: 1,
          maxPlayers: 1,
          status: "backlog",
          pitch: "A shifting mansion puzzle game that lives in your notebook.",
          trailerYoutubeId: null,
          coverUrl: null,
          createdAt: daysAgo(now, 10),
          createdBy: memberId,
        },
        {
          id: liesOfPId,
          title: "Lies of P",
          platform: "PC / PS5 / Xbox",
          minPlayers: 1,
          maxPlayers: 1,
          status: "backlog",
          pitch: "Dark Pinocchio Soulslike. Currently blocked by popular demand.",
          trailerYoutubeId: null,
          coverUrl: null,
          createdAt: daysAgo(now, 6),
          createdBy: adminId,
        },
      ])
      .run();

    tx.insert(gameRatings)
      .values([
        { gameId: finishedId, userId: adminId, stars: 5, createdAt: daysAgo(now, 7) },
        { gameId: finishedId, userId: memberId, stars: 4, createdAt: daysAgo(now, 6) },
      ])
      .run();

    const roundId = newId();
    tx.insert(rounds)
      .values({
        id: roundId,
        status: "open",
        openedAt: daysAgo(now, 12),
      })
      .run();

    tx.insert(casts)
      .values([
        {
          id: newId(),
          userId: adminId,
          gameId: hadesId,
          roundId,
          points: 2,
          carried: true,
          status: "active",
          castAt: daysAgo(now, 14),
        },
        {
          id: newId(),
          userId: adminId,
          gameId: balatroId,
          roundId,
          points: 3,
          carried: false,
          status: "active",
          castAt: daysAgo(now, 5),
        },
        {
          id: newId(),
          userId: adminId,
          gameId: splitId,
          roundId,
          points: 2,
          carried: false,
          status: "active",
          castAt: daysAgo(now, 4),
        },
        {
          id: newId(),
          userId: memberId,
          gameId: hadesId,
          roundId,
          points: 3,
          carried: false,
          status: "active",
          castAt: daysAgo(now, 6),
        },
        {
          id: newId(),
          userId: memberId,
          gameId: balatroId,
          roundId,
          points: 2,
          carried: false,
          status: "active",
          castAt: daysAgo(now, 3),
        },
        {
          id: newId(),
          userId: memberId,
          gameId: bluePrinceId,
          roundId,
          points: 2,
          carried: false,
          status: "active",
          castAt: daysAgo(now, 2),
        },
        {
          id: newId(),
          userId: memberId,
          gameId: liesOfPId,
          roundId,
          points: 1,
          carried: false,
          status: "active",
          castAt: daysAgo(now, 1),
        },
      ])
      .run();

    tx.insert(vetoes)
      .values([
        { gameId: liesOfPId, userId: adminId, createdAt: daysAgo(now, 4) },
        { gameId: liesOfPId, userId: memberId, createdAt: daysAgo(now, 3) },
      ])
      .run();

    const inviteTokenId = newId();
    tx.insert(inviteTokens)
      .values({
        id: inviteTokenId,
        createdBy: adminId,
        usedBy: null,
        reservedFor: null,
        expiresAt: new Date(now.getTime() + INVITE_TTL_DAYS * DAY_MS),
        createdAt: now,
      })
      .run();
    hooks.onInviteToken?.(inviteTokenId);

    return { inviteTokenId };
  });
}

const entryUrl = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : null;

if (entryUrl === import.meta.url) {
  let inviteFileWritten = false;
  try {
    await seed(getDb(), new Date(), {
      onInviteToken: (token) => {
        writeInviteFile(DEMO_INVITE_FILENAME, token);
        inviteFileWritten = true;
      },
    });
    console.log("Seeded database with demo data.");
    console.log(
      `[mondayquest] Demo invite link written to ${DEMO_INVITE_FILENAME} under DATA_DIR.`,
    );
  } catch (error) {
    if (inviteFileWritten) clearInviteFile(DEMO_INVITE_FILENAME);
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
