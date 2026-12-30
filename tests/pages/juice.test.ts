import { describe, expect, it, vi } from "vitest";
import { JUICE } from "../../src/components/juice/timing";
import { confirmThenCelebrate } from "../../src/components/juice/flow";

describe("JUICE constants", () => {
  it("pins the spec's timing values", () => {
    expect(JUICE.pressScale).toBe(0.96);
    expect(JUICE.pageFadeMs).toBe(150);
    expect(JUICE.loveBurstCount).toBe(6);
    expect(JUICE.nopeShakeMs).toBe(300);
    expect(JUICE.pickBannerMs).toBe(800);
    expect(JUICE.finishStampMs).toBe(700);
    expect(JUICE.burstMs).toBe(600);
  });
});

describe("confirmThenCelebrate", () => {
  it("runs mutate → onConfirmed → refresh, waiting settleMs before refresh", async () => {
    vi.useFakeTimers();
    const order: string[] = [];
    const promise = confirmThenCelebrate({
      mutate: async () => {
        order.push("mutate");
      },
      onConfirmed: () => {
        order.push("celebrate");
      },
      refresh: async () => {
        order.push("refresh");
      },
      settleMs: 800,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(["mutate", "celebrate"]);
    await vi.advanceTimersByTimeAsync(799);
    expect(order).toEqual(["mutate", "celebrate"]);
    await vi.advanceTimersByTimeAsync(1);
    await promise;
    expect(order).toEqual(["mutate", "celebrate", "refresh"]);
    vi.useRealTimers();
  });

  it("propagates mutation errors without celebrating or refreshing", async () => {
    const onConfirmed = vi.fn();
    const refresh = vi.fn();
    await expect(
      confirmThenCelebrate({
        mutate: async () => {
          throw new Error("rejected");
        },
        onConfirmed,
        refresh,
        settleMs: 800,
      }),
    ).rejects.toThrow("rejected");
    expect(onConfirmed).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes immediately when settleMs is 0", async () => {
    const order: string[] = [];
    await confirmThenCelebrate({
      mutate: async () => {
        order.push("mutate");
      },
      onConfirmed: () => {
        order.push("celebrate");
      },
      refresh: async () => {
        order.push("refresh");
      },
      settleMs: 0,
    });
    expect(order).toEqual(["mutate", "celebrate", "refresh"]);
  });
});
