// Shared juice timings and feel constants. Domain-constant rule: these
// live here (colocated pure module), never hardcoded inline in components.
export const JUICE = {
  pressScale: 0.96,
  pageFadeMs: 150,
  loveBurstCount: 6,
  nopeShakeMs: 300,
  pickBannerMs: 800,
  finishStampMs: 700,
  burstMs: 600,
} as const;
