import { describe, expect, it } from "vitest";
import {
  formatInviteDate,
  inviteStatusDisplay,
  inviteUrl,
  isSetupToken,
} from "../../src/components/SettingsInviteFormat.ts";

describe("inviteStatusDisplay", () => {
  it("maps each invite status to a distinct label", () => {
    expect(inviteStatusDisplay("active").label).toBe("Active");
    expect(inviteStatusDisplay("used").label).toBe("Used");
    expect(inviteStatusDisplay("expired").label).toBe("Expired");
  });

  it("gives each status a distinct non-empty chip style", () => {
    const classes = [
      inviteStatusDisplay("active").className,
      inviteStatusDisplay("used").className,
      inviteStatusDisplay("expired").className,
    ];
    expect(new Set(classes).size).toBe(3);
    for (const className of classes) {
      expect(className.length).toBeGreaterThan(0);
    }
  });
});

describe("inviteUrl", () => {
  it("builds a join link from the origin and token", () => {
    expect(inviteUrl("https://games.example.ts.net", "tok123")).toBe(
      "https://games.example.ts.net/join/tok123",
    );
  });

  it("does not double the slash when the origin ends with one", () => {
    expect(inviteUrl("http://localhost:3000/", "tok123")).toBe(
      "http://localhost:3000/join/tok123",
    );
  });
});

describe("formatInviteDate", () => {
  it("formats an ISO timestamp as a date", () => {
    expect(formatInviteDate("2027-01-03T08:15:00.000Z")).toBe("2027-01-03");
  });

  it("falls back to unknown for unparseable values", () => {
    expect(formatInviteDate("nope")).toBe("unknown");
  });
});

describe("isSetupToken", () => {
  it("recognises tokens created by the setup bootstrap", () => {
    expect(isSetupToken("setup")).toBe(true);
    expect(isSetupToken("user-id-123")).toBe(false);
  });
});
