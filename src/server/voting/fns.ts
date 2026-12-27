import { createServerFn } from "@tanstack/react-start";
import { getDb } from "../db/client.ts";
import { withAdmin, withSession } from "../auth/fns.ts";
import { schemaValidator } from "../auth/schemas.ts";
import {
  castPointsInputSchema,
  confirmPickInputSchema,
  emptyInputSchema,
  flagGameInputSchema,
  gameIdInputSchema,
  recordSwipeInputSchema,
  revokePointsInputSchema,
  unflagGameInputSchema,
} from "./schemas.ts";
import { closeOpenRound, confirmPick as confirmPickInRound } from "./rounds.ts";
import {
  castPointsFor,
  flagGameFor,
  getRoundStateFor,
  getSwipeDeckFor,
  recordSwipeFor,
  resetMySwipesFor,
  revokePointsFor,
  uncastPointFor,
  unflagGameFor,
} from "./service.ts";

export { getUnspentPoints } from "./rounds.ts";

export const getRound = createServerFn({ method: "GET" })
  .middleware([withSession])
  .validator(schemaValidator(emptyInputSchema))
  .handler(async ({ context }) =>
    await getRoundStateFor(await getDb(), context.user.id),
  );

export const castPoints = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(castPointsInputSchema))
  .handler(async ({ context, data }) =>
    await castPointsFor(await getDb(), context.user.id, data.gameId, data.points),
  );

export const revokePoints = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(revokePointsInputSchema))
  .handler(async ({ context, data }) =>
    await revokePointsFor(await getDb(), context.user.id, data.castId),
  );

export const uncastPoint = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(gameIdInputSchema))
  .handler(async ({ context, data }) =>
    await uncastPointFor(await getDb(), context.user.id, data.gameId),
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
    await closeOpenRound(await getDb(), {
      reason: "forced",
      triggeredBy: context.user.id,
    });
    return {};
  });

export const confirmPick = createServerFn({ method: "POST" })
  .middleware([withAdmin])
  .validator(schemaValidator(confirmPickInputSchema))
  .handler(async ({ data }) => {
    const result = await confirmPickInRound(await getDb(), data.gameId);
    return { winnerGameId: result.winnerGameId };
  });
