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
import { closeRound, confirmPick as confirmPickInRound } from "./rounds.ts";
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
  .handler(({ context }) => getRoundStateFor(getDb(), context.user.id));

export const castPoints = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(castPointsInputSchema))
  .handler(({ context, data }) =>
    castPointsFor(getDb(), context.user.id, data.gameId, data.points),
  );

export const revokePoints = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(revokePointsInputSchema))
  .handler(({ context, data }) =>
    revokePointsFor(getDb(), context.user.id, data.castId),
  );

export const uncastPoint = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(gameIdInputSchema))
  .handler(({ context, data }) =>
    uncastPointFor(getDb(), context.user.id, data.gameId),
  );

export const flagGame = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(flagGameInputSchema))
  .handler(({ context, data }) => {
    flagGameFor(getDb(), context.user.id, data.gameId);
    return {};
  });

export const unflagGame = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(unflagGameInputSchema))
  .handler(({ context, data }) => {
    unflagGameFor(getDb(), context.user.id, data.gameId);
    return {};
  });

export const getSwipeDeck = createServerFn({ method: "GET" })
  .middleware([withSession])
  .validator(schemaValidator(emptyInputSchema))
  .handler(({ context }) => ({
    deck: getSwipeDeckFor(getDb(), context.user.id),
  }));

export const recordSwipe = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(recordSwipeInputSchema))
  .handler(({ context, data }) => {
    recordSwipeFor(getDb(), context.user.id, data.gameId, data.liked);
    return {};
  });

export const resetMySwipes = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(emptyInputSchema))
  .handler(({ context }) => {
    resetMySwipesFor(getDb(), context.user.id);
    return {};
  });

export const pickNow = createServerFn({ method: "POST" })
  .middleware([withAdmin])
  .validator(schemaValidator(emptyInputSchema))
  .handler(({ context }) => {
    closeRound(getDb(), "forced", context.user.id);
    return {};
  });

export const confirmPick = createServerFn({ method: "POST" })
  .middleware([withAdmin])
  .validator(schemaValidator(confirmPickInputSchema))
  .handler(({ data }) => {
    const result = confirmPickInRound(getDb(), data.gameId);
    return { winnerGameId: result.winnerGameId };
  });
