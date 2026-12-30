import { queryOptions } from "@tanstack/react-query";
import { getMe } from "../server/auth/fns";
import { getGame, listGames } from "../server/games/fns";
import { getRound } from "../server/voting/fns";

export const roundQueryOptions = queryOptions({
  queryKey: ["round"],
  queryFn: () => getRound({ data: {} }),
});

export const gamesQueryOptions = queryOptions({
  queryKey: ["games"],
  queryFn: () => listGames({ data: {} }),
});

export const gameQueryOptions = (id: string) =>
  queryOptions({
    queryKey: ["games", id],
    queryFn: () => getGame({ data: { id } }),
  });

export const meQueryOptions = queryOptions({
  queryKey: ["me"],
  queryFn: () => getMe({ data: {} }),
});
