import { describe, expect, it } from "vitest";
import { burstParticles } from "../../src/components/juice/particles";

describe("burstParticles", () => {
  it("returns exactly count particles", () => {
    expect(burstParticles(6)).toHaveLength(6);
  });
  it("is deterministic (SSR-safe: no Math.random)", () => {
    expect(burstParticles(6)).toEqual(burstParticles(6));
  });
  it("spreads angles across the full circle and keeps distances in range", () => {
    const particles = burstParticles(6);
    const angles = particles.map((p) => p.angle);
    expect(Math.min(...angles)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...angles)).toBeLessThan(360);
    for (const p of particles) {
      expect(p.distance).toBeGreaterThanOrEqual(24);
      expect(p.distance).toBeLessThanOrEqual(64);
      expect(p.size).toBeGreaterThanOrEqual(10);
      expect(p.size).toBeLessThanOrEqual(18);
    }
  });
});
