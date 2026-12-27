import { createServerFn } from "@tanstack/react-start";
import { withAdmin, withSession } from "../auth/fns.ts";
import { schemaValidator } from "../auth/schemas.ts";
import { getDb } from "../db/client.ts";
import { enforceUserRateLimit, gameCreateRateLimiter } from "../rateLimit.ts";
import {
  addPitchInputSchema,
  createGameInputSchema,
  deleteGameInputSchema,
  deletePitchInputSchema,
  editPitchInputSchema,
  finishGameInputSchema,
  getGameInputSchema,
  listGamesInputSchema,
  rateGameInputSchema,
  startPlayingInputSchema,
  updateGameInputSchema,
} from "./schemas.ts";
import {
  addPitchFor,
  createGameFor,
  deleteGameFor,
  deletePitchFor,
  editPitchFor,
  finishGameFor,
  getGameFor,
  listGamesFor,
  rateGameFor,
  startPlayingFor,
  updateGameFor,
} from "./service.ts";

export const listGames = createServerFn({ method: "GET" })
  .middleware([withSession])
  .validator(schemaValidator(listGamesInputSchema))
  .handler(async ({ context, data }) =>
    await listGamesFor(getDb(), context.user.id, data.status),
  );

export const getGame = createServerFn({ method: "GET" })
  .middleware([withSession])
  .validator(schemaValidator(getGameInputSchema))
  .handler(async ({ context, data }) => await getGameFor(getDb(), context.user.id, data.id));

export const createGame = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(createGameInputSchema))
  .handler(async ({ context, data }) => {
    enforceUserRateLimit(gameCreateRateLimiter, "game-create", context.user.id);
    return await createGameFor(getDb(), context.user.id, data);
  });

export const updateGame = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(updateGameInputSchema))
  .handler(async ({ data }) => {
    const { id, ...values } = data;
    await updateGameFor(getDb(), id, values);
    return {};
  });

export const deleteGame = createServerFn({ method: "POST" })
  .middleware([withAdmin])
  .validator(schemaValidator(deleteGameInputSchema))
  .handler(async ({ data }) => {
    await deleteGameFor(getDb(), data.id);
    return {};
  });

export const startPlaying = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(startPlayingInputSchema))
  .handler(async ({ data }) => {
    await startPlayingFor(getDb(), data.gameId);
    return {};
  });

export const finishGame = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(finishGameInputSchema))
  .handler(async ({ context, data }) =>
    await finishGameFor(getDb(), context.user.id, data.gameId, data.stars),
  );

export const rateGame = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(rateGameInputSchema))
  .handler(async ({ context, data }) => {
    await rateGameFor(getDb(), context.user.id, data.gameId, data.stars);
    return {};
  });

export const addPitch = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(addPitchInputSchema))
  .handler(async ({ context, data }) =>
    await addPitchFor(getDb(), context.user.id, data.gameId, data.text),
  );

export const editPitch = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(editPitchInputSchema))
  .handler(async ({ context, data }) => {
    await editPitchFor(getDb(), context.user.id, data.id, data.text);
    return {};
  });

export const deletePitch = createServerFn({ method: "POST" })
  .middleware([withSession])
  .validator(schemaValidator(deletePitchInputSchema))
  .handler(async ({ context, data }) => {
    await deletePitchFor(getDb(), context.user, data.id);
    return {};
  });
