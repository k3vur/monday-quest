// Link to the game's public RAWG page. Slugs come from the RAWG search/detail
// responses and are stored on the game row; the slug is part of the URL path,
// so encode it defensively.
export function rawgGameUrl(slug: string): string {
  return `https://rawg.io/games/${encodeURIComponent(slug)}`;
}
