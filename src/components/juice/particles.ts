export interface BurstParticle {
  angle: number;
  distance: number;
  delay: number;
  size: number;
}

/**
 * Deterministic burst particle configs — derived from the index only, never
 * Math.random, so SSR and client hydration render identical markup.
 */
export function burstParticles(count: number): BurstParticle[] {
  if (count <= 0) return [];
  return Array.from({ length: count }, (_, i) => ({
    angle: (360 / count) * i + 15,
    distance: 24 + (i % 3) * 20,
    delay: i * 40,
    size: 10 + (i % 3) * 4,
  }));
}
