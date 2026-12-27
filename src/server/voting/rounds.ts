import { and, desc, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { BUDGET_PER_ROUND } from "../../lib/config.ts";
import { newId } from "../../lib/ids.ts";
import type { DB } from "../db/client.ts";
import type * as schema from "../db/schema.ts";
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
  return await (db as unknown as BetterSQLite3Database<typeof schema>).transaction((tx) => {
    const existing = tx
      .select()
      .from(rounds)
      .where(eq(rounds.status, "open"))
      .orderBy(desc(rounds.openedAt))
      .get();
    if (existing) return existing;
    const created = tx
      .insert(rounds)
      .values({ id: newId(), status: "open", openedAt: new Date() })
      .returning()
      .get();
    if (!created) throw new Error("Could not open a voting round.");
    return created;
  });
}

export function closeRoundInTransaction(
  db: BetterSQLite3Database<typeof schema>,
  reason: "finish" | "forced",
  triggeredBy?: string,
): CloseRoundResult | null {
  const openRound = db
    .select()
    .from(rounds)
    .where(eq(rounds.status, "open"))
    .orderBy(desc(rounds.openedAt))
    .get();
  if (!openRound) return null;

  const backlogGames = db
    .select()
    .from(games)
    .where(eq(games.status, "backlog"))
    .all();
  const activeCasts = db
    .select()
    .from(casts)
    .where(eq(casts.status, "active"))
    .all();
  const allVetoes = db.select().from(vetoes).all();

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

  db.update(rounds)
    .set({
      status: "picking",
      standingsJson: JSON.stringify(standings),
      closedAt: new Date(),
      closedReason: reason,
      triggeredBy: triggeredBy ?? null,
    })
    .where(eq(rounds.id, openRound.id))
    .run();

  return { roundId: openRound.id, standings };
}

export async function closeRound(
  db: DB,
  reason: "finish" | "forced",
  triggeredBy?: string,
): Promise<CloseRoundResult | null> {
  return await (db as unknown as BetterSQLite3Database<typeof schema>).transaction(
    (tx) => closeRoundInTransaction(tx, reason, triggeredBy),
    { behavior: "immediate" },
  );
}

export async function confirmPick(
  db: DB,
  gameId: string,
): Promise<ConfirmPickResult> {
  return await (db as unknown as BetterSQLite3Database<typeof schema>).transaction((tx) => {
    const pickingRound = tx
      .select()
      .from(rounds)
      .where(eq(rounds.status, "picking"))
      .orderBy(desc(rounds.openedAt))
      .get();
    if (!pickingRound) {
      throw new Error("No round is waiting for a pick.");
    }
    const game = tx.select().from(games).where(eq(games.id, gameId)).get();
    if (!game) throw new Error("Game not found.");
    if (game.status !== "backlog") {
      throw new Error("Only backlog games can be picked.");
    }

    const now = new Date();
    const newRoundId = newId();

    tx.insert(rounds)
      .values({ id: newRoundId, status: "open", openedAt: now })
      .run();

    tx.update(games)
      .set({ status: "chosen", decidedAt: now })
      .where(eq(games.id, gameId))
      .run();

    const activeCasts = tx
      .select()
      .from(casts)
      .where(eq(casts.status, "active"))
      .all();

    for (const cast of activeCasts) {
      if (cast.gameId === gameId) {
        tx.update(casts)
          .set({ status: "consumed", consumedAt: now })
          .where(eq(casts.id, cast.id))
          .run();
      } else {
        const nextPoints = carryoverPoints(cast.points);
        if (nextPoints === null) {
          tx.delete(casts).where(eq(casts.id, cast.id)).run();
        } else {
          tx.update(casts)
            .set({
              points: nextPoints,
              carried: true,
              roundId: newRoundId,
            })
            .where(eq(casts.id, cast.id))
            .run();
        }
      }
    }

    tx.update(rounds)
      .set({ status: "done", winnerGameId: gameId })
      .where(eq(rounds.id, pickingRound.id))
      .run();

    return { winnerGameId: gameId, newRoundId };
  });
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
