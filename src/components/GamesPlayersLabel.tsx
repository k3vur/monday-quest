export interface GamesPlayersLabelProps {
  minPlayers: number | null;
  maxPlayers: number | null;
}

export function formatPlayers(
  minPlayers: number | null,
  maxPlayers: number | null,
): string | null {
  if (minPlayers !== null && maxPlayers !== null) {
    if (minPlayers === maxPlayers) {
      return minPlayers === 1 ? "1 player" : `${minPlayers} players`;
    }
    return `${minPlayers}–${maxPlayers} players`;
  }
  if (minPlayers !== null) return `${minPlayers}+ players`;
  if (maxPlayers !== null) return `up to ${maxPlayers} players`;
  return null;
}

export function GamesPlayersLabel({ minPlayers, maxPlayers }: GamesPlayersLabelProps) {
  const label = formatPlayers(minPlayers, maxPlayers);
  if (!label) return null;
  return <span>{label}</span>;
}
