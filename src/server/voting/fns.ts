import { createServerFn } from "@tanstack/react-start";
import { getDb } from "../db/client.ts";
import { withAdmin, withSession } from "../auth/fns.ts";
import { schemaValidator } from "../auth/schemas.ts";
import {
  applySwipeDecisionInputSchema,
  confirmPickInputSchema,
  emptyInputSchema,
  flagGameInputSchema,
  recordSwipeInputSchema,
  setVoteInputSchema,
  unflagGameInputSchema,
} from "./schemas.ts";
import {
  confirmPick as confirmPickInRound,
  forceCloseRoundFor,
} from "./rounds.ts";
import {
  applySwipeDecisionFor,
  flagGameFor,
  getRoundStateFor,
  getSwipeDeckFor,
  recordSwipeFor,
  resetMySwipesFor,
  setVoteFor,
  unflagGameFor,
} from "./service.ts";

export { getLovesLeft } from "./rounds.ts";

export const getRound = createServerFn({ method: "GET" })
  .middleware([withSession])
  .validator(schemaValidator(emptyInputSchema))
  .handler(async ({ context }) =>
    await getRoundStateFor(await getDb(), context.user.id),
  );

export const setVote = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(setVoteInputSchema))
  .handler(async ({ context, data }) =>
    await setVoteFor(await getDb(), context.user.id, data.gameId, data.level),
  );

export const flagGame = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(flagGameInputSchema))
  .handler(async ({ context, data }) => {
    await flagGameFor(await getDb(), context.user.id, data.gameId);
    return {};
  });

export const unflagGame = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(unflagGameInputSchema))
  .handler(async ({ context, data }) => {
    await unflagGameFor(await getDb(), context.user.id, data.gameId);
    return {};
  });

export const getSwipeDeck = createServerFn({ method: "GET" })
  .middleware([withSession])
  .validator(schemaValidator(emptyInputSchema))
  .handler(async ({ context }) => ({
    deck: await getSwipeDeckFor(await getDb(), context.user.id),
  }));

export const recordSwipe = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(recordSwipeInputSchema))
  .handler(async ({ context, data }) => {
    await recordSwipeFor(await getDb(), context.user.id, data.gameId, data.liked);
    return {};
  });

export const applySwipeDecision = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(applySwipeDecisionInputSchema))
  .handler(async ({ context, data }) =>
    await applySwipeDecisionFor(await getDb(), context.user.id, data.gameId, data.decision),
  );

export const resetMySwipes = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(emptyInputSchema))
  .handler(async ({ context }) => {
    await resetMySwipesFor(await getDb(), context.user.id);
    return {};
  });

export const pickNow = createServerFn({ method: "POST" })
  .middleware([withAdmin])
  .validator(schemaValidator(emptyInputSchema))
  .handler(async ({ context }) => {
    await forceCloseRoundFor(await getDb(), context.user.id);
    return {};
  });

export const confirmPick = createServerFn({ method: "POST" })
  .middleware([withAdmin])
  .validator(schemaValidator(confirmPickInputSchema))
  .handler(async ({ data }) => {
    const result = await confirmPickInRound(await getDb(), data.gameId);
    return { winnerGameId: result.winnerGameId };
  });
