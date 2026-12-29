import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { BUDGET_PER_ROUND } from "../../lib/config.ts";
import { newId } from "../../lib/ids.ts";
import type { DB } from "../db/client.ts";
import { runBatch } from "../db/batch.ts";
import { casts, games, rounds, vetoes } from "../db/schema.ts";
import {
  buildStandings,
  carryoverPoints,
  preSelectGameId as preSelectFromStandings,
  score,
  unspentBudget,
  type StandingEntry,
} from "./engine.ts";

export type RoundRow = typeof rounds.$inferSelect;

export interface CloseRoundResult {
  roundId: string;
  standings: StandingEntry[];
}

export interface ConfirmPickResult {
  winnerGameId: string;
  newRoundId: string;
}

export function parseStandings(
  standingsJson: string | null | undefined,
): StandingEntry[] {
  if (!standingsJson) return [];
  try {
    const parsed: unknown = JSON.parse(standingsJson);
    if (!Array.isArray(parsed)) return [];
    const entries: StandingEntry[] = [];
    for (const item of parsed) {
      if (typeof item !== "object" || item === null) continue;
      const record = item as Record<string, unknown>;
      if (
        typeof record.gameId !== "string" ||
        typeof record.score !== "number" ||
        typeof record.flagCount !== "number"
      ) {
        continue;
      }
      entries.push({
        gameId: record.gameId,
        score: record.score,
        flagCount: record.flagCount,
      });
    }
    return entries;
  } catch {
    return [];
  }
}

export async function currentRound(db: DB): Promise<RoundRow | null> {
  const picking = await db
    .select()
    .from(rounds)
    .where(eq(rounds.status, "picking"))
    .orderBy(desc(rounds.openedAt))
    .get();
  if (picking) return picking;
  return (
    (await db
      .select()
      .from(rounds)
      .where(eq(rounds.status, "open"))
      .orderBy(desc(rounds.openedAt))
      .get()) ?? null
  );
}

export async function ensureOpenRound(db: DB): Promise<RoundRow> {
  const existing = await db
    .select()
    .from(rounds)
    .where(eq(rounds.status, "open"))
    .orderBy(desc(rounds.openedAt))
    .get();
  if (existing) return existing;

  const id = newId();
  const now = new Date();
  try {
    await db.run(sql`
      INSERT INTO rounds (id, status, opened_at)
      SELECT ${id}, 'open', ${now.getTime()}
      WHERE NOT EXISTS (SELECT 1 FROM rounds WHERE status = 'open')
    `);
  } catch (error) {
    // A partial unique index (or another concurrent bootstrap) may have won
    // the race; if an open round now exists, that is the round to use.
    const winner = await db
      .select()
      .from(rounds)
      .where(eq(rounds.status, "open"))
      .orderBy(desc(rounds.openedAt))
      .get();
    if (winner) return winner;
    throw error;
  }

  const created = await db
    .select()
    .from(rounds)
    .where(eq(rounds.status, "open"))
    .orderBy(desc(rounds.openedAt))
    .get();
  if (!created) throw new Error("Could not open a voting round.");
  return created;
}

export async function closeOpenRound(
  db: DB,
  opts: { reason: "finish" | "forced"; triggeredBy?: string },
): Promise<{ roundId: string | null }> {
  const openRound = await db
    .select()
    .from(rounds)
    .where(eq(rounds.status, "open"))
    .orderBy(desc(rounds.openedAt))
    .get();
  if (!openRound) return { roundId: null };

  const now = new Date();
  const frozen = await db
    .update(rounds)
    .set({
      status: "picking",
      closedReason: opts.reason,
      closedAt: now,
      triggeredBy: opts.triggeredBy ?? null,
    })
    .where(and(eq(rounds.id, openRound.id), eq(rounds.status, "open")))
    .returning({ id: rounds.id });
  if (frozen.length === 0) return { roundId: null };

  // Casting is now blocked by the round-status guards on the cast/revoke
  // writes, so this snapshot is stable until the pick is confirmed.
  const backlogGames = await db
    .select()
    .from(games)
    .where(eq(games.status, "backlog"))
    .all();
  const activeCasts = await db
    .select()
    .from(casts)
    .where(eq(casts.status, "active"))
    .all();
  const allVetoes = await db.select().from(vetoes).all();

  const flagCounts = new Map<string, number>();
  for (const veto of allVetoes) {
    flagCounts.set(veto.gameId, (flagCounts.get(veto.gameId) ?? 0) + 1);
  }

  const standings = buildStandings(
    backlogGames.map((game) => ({
      gameId: game.id,
      score: score(game.id, activeCasts),
      flagCount: flagCounts.get(game.id) ?? 0,
      createdAt: game.createdAt,
    })),
  );

  await db
    .update(rounds)
    .set({ standingsJson: JSON.stringify(standings) })
    .where(
      and(
        eq(rounds.id, openRound.id),
        eq(rounds.status, "picking"),
        isNull(rounds.standingsJson),
      ),
    )
    .run();

  return { roundId: openRound.id };
}

export async function forceCloseRoundFor(
  db: DB,
  userId: string,
): Promise<{ roundId: string | null }> {
  // The forced close is only available between games; a playing game must be
  // finished first so the pick confirm cannot be blocked by it.
  const playingGame = await db
    .select({ id: games.id })
    .from(games)
    .where(eq(games.status, "playing"))
    .get();
  if (playingGame) {
    throw new Error(
      "Another game is already playing. Finish it before picking the next game.",
    );
  }
  return closeOpenRound(db, { reason: "forced", triggeredBy: userId });
}

export async function closeRound(
  db: DB,
  reason: "finish" | "forced",
  triggeredBy?: string,
): Promise<CloseRoundResult | null> {
  const { roundId } = await closeOpenRound(db, { reason, triggeredBy });
  if (!roundId) return null;
  const round = await db
    .select()
    .from(rounds)
    .where(eq(rounds.id, roundId))
    .get();
  return { roundId, standings: parseStandings(round?.standingsJson) };
}

export async function confirmPick(
  db: DB,
  gameId: string,
): Promise<ConfirmPickResult> {
  const pickingRound = await db
    .select()
    .from(rounds)
    .where(eq(rounds.status, "picking"))
    .orderBy(desc(rounds.openedAt))
    .get();
  if (!pickingRound) {
    throw new Error("No round is waiting for a pick.");
  }
  const game = await db.select().from(games).where(eq(games.id, gameId)).get();
  if (!game) throw new Error("Game not found.");
  if (game.status !== "backlog") {
    throw new Error("Only backlog games can be picked.");
  }

  const now = new Date();
  // Guarded claim: the round flips to "done" only while the game is still
  // backlog and no other game is playing, so a pick cannot start a game
  // while another one is (the games_single_playing_idx unique index backs
  // this up on the game write below).
  const claimed = await db
    .update(rounds)
    .set({ status: "done", winnerGameId: gameId })
    .where(
      and(
        eq(rounds.id, pickingRound.id),
        eq(rounds.status, "picking"),
        sql`EXISTS (SELECT 1 FROM games WHERE id = ${gameId} AND status = 'backlog')`,
        sql`NOT EXISTS (SELECT 1 FROM games WHERE status = 'playing')`,
      ),
    )
    .returning({ id: rounds.id });
  if (claimed.length === 0) {
    // Another writer changed the round, the game, or a game started playing;
    // report the same conflict the serialized transaction would have reported.
    const currentPicking = await db
      .select()
      .from(rounds)
      .where(eq(rounds.status, "picking"))
      .orderBy(desc(rounds.openedAt))
      .get();
    if (!currentPicking) throw new Error("No round is waiting for a pick.");
    const currentGame = await db
      .select()
      .from(games)
      .where(eq(games.id, gameId))
      .get();
    if (!currentGame) throw new Error("Game not found.");
    if (currentGame.status !== "backlog") {
      throw new Error("Only backlog games can be picked.");
    }
    const playingGame = await db
      .select({ id: games.id })
      .from(games)
      .where(eq(games.status, "playing"))
      .get();
    if (playingGame) {
      throw new Error(
        "Another game is already playing. Finish it before picking the next game.",
      );
    }
    throw new Error("Could not confirm the pick. Try again.");
  }

  const nextRound = await ensureOpenRound(db);
  const newRoundId = nextRound.id;

  const activeCasts = await db
    .select()
    .from(casts)
    .where(
      and(eq(casts.status, "active"), eq(casts.roundId, pickingRound.id)),
    )
    .all();

  // The pick now starts the game immediately (backlog → playing), so
  // decidedAt marks when the pick was confirmed and startedAt when it began.
  const statements: BatchItem<"sqlite">[] = [
    db
      .update(games)
      .set({ status: "playing", startedAt: now, decidedAt: now })
      .where(eq(games.id, gameId)),
  ];
  for (const cast of activeCasts) {
    if (cast.gameId === gameId) {
      statements.push(
        db
          .update(casts)
          .set({ status: "consumed", consumedAt: now })
          .where(eq(casts.id, cast.id)),
      );
      continue;
    }
    const nextPoints = carryoverPoints(cast.points);
    if (nextPoints === null) {
      statements.push(db.delete(casts).where(eq(casts.id, cast.id)));
    } else {
      statements.push(
        db
          .update(casts)
          .set({ points: nextPoints, carried: true, roundId: newRoundId })
          .where(eq(casts.id, cast.id)),
      );
    }
  }
  await runBatch(db, statements);

  return { winnerGameId: gameId, newRoundId };
}

export async function preSelectedGameId(
  db: DB,
  round: Pick<RoundRow, "standingsJson">,
): Promise<string | null> {
  const standings = parseStandings(round.standingsJson);
  if (standings.length === 0) return null;
  const backlogIds = new Set(
    (
      await db
        .select({ id: games.id })
        .from(games)
        .where(eq(games.status, "backlog"))
        .all()
    ).map((row) => row.id),
  );
  return preSelectFromStandings(
    standings.filter((entry) => backlogIds.has(entry.gameId)),
  );
}

export async function getUnspentPoints(db: DB, userId: string): Promise<number> {
  const round = await currentRound(db);
  if (!round) return BUDGET_PER_ROUND;
  const activeCasts = await db
    .select()
    .from(casts)
    .where(and(eq(casts.roundId, round.id), eq(casts.status, "active")))
    .all();
  return unspentBudget(userId, activeCasts, round.id);
}
