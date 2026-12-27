import { createServerFn } from "@tanstack/react-start";
import { withSession } from "../auth/fns.ts";
import { schemaValidator } from "../auth/schemas.ts";
import { enforceUserRateLimit, rawgSearchRateLimiter } from "../rateLimit.ts";
import { rawgSearchInputSchema } from "./schemas.ts";
import { searchRawgGames } from "./service.ts";

export const searchGamesExternal = createServerFn({ method: "GET" })
  .middleware([withSession])
  .validator(schemaValidator(rawgSearchInputSchema))
  .handler(async ({ context, data }) => {
    enforceUserRateLimit(rawgSearchRateLimiter, "rawg-search", context.user.id);
    return await searchRawgGames(data.query);
  });
