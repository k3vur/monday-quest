import { describe, expect, it } from "vitest";
import { duplicateGameReason } from "../../src/components/GamesDuplicateStatus.ts";

describe("duplicateGameReason", () => {
  it("gives each lifecycle status its own reason", () => {
    expect(duplicateGameReason("backlog")).toBe("Already in the backlog");
    expect(duplicateGameReason("playing")).toBe("Currently playing");
    expect(duplicateGameReason("finished")).toBe("Already finished");
  });
});
