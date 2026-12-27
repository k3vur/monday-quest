import { describe, expect, it, vi } from "vitest";
import { BadRequestError } from "../../src/server/errors";
import {
  issueJoinSessionCookie,
  JOIN_COOKIE_FAILURE_MESSAGE,
  JOIN_RECOVERY_FAILURE_MESSAGE,
} from "../../src/server/auth/joinSession";

const user = { id: "user-1", name: "Alex", sessionVersion: 1 };

describe("issueJoinSessionCookie", () => {
  it("uses the issued cookie on success without creating recovery", async () => {
    const set = vi.fn(async () => undefined);
    const clear = vi.fn();
    const recover = vi.fn(() => "unused recovery");
    await issueJoinSessionCookie(user, { set, clear }, recover);
    expect(set).toHaveBeenCalledWith(user);
    expect(clear).not.toHaveBeenCalled();
    expect(recover).not.toHaveBeenCalled();
  });

  it("clears best-effort and gives a recovery message when issuance fails", async () => {
    const set = vi.fn(async () => {
      throw new Error("headers already sent");
    });
    const clear = vi.fn(() => {
      throw new Error("also unable to clear");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(issueJoinSessionCookie(user, { set, clear })).rejects.toEqual(
        expect.objectContaining({
          name: "BadRequestError",
          message: JOIN_COOKIE_FAILURE_MESSAGE,
          status: 400,
        }),
      );
      await expect(issueJoinSessionCookie(user, { set, clear })).rejects.toBeInstanceOf(
        BadRequestError,
      );
      expect(clear).toHaveBeenCalledTimes(2);
      expect(log).toHaveBeenCalledWith(
        "[games-backlog] Session cookie issuance failed after join.",
      );
      expect(log.mock.calls.flat().join(" ")).not.toContain("headers already sent");
    } finally {
      log.mockRestore();
    }
  });

  it("uses a freshly created recovery message after issuance fails", async () => {
    const set = vi.fn(async () => {
      throw new Error("headers already sent");
    });
    const clear = vi.fn();
    const recover = vi.fn(() => "Use this new recovery link: https://games.example.test/join/new");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(issueJoinSessionCookie(user, { set, clear }, recover)).rejects.toMatchObject({
        message: "Use this new recovery link: https://games.example.test/join/new",
      });
      expect(recover).toHaveBeenCalledTimes(1);
      expect(log.mock.calls.flat().join(" ")).not.toContain("https://games.example.test");
    } finally {
      log.mockRestore();
    }
  });

  it("gives an operator recovery message if automatic recovery fails", async () => {
    const set = vi.fn(async () => {
      throw new Error("headers already sent");
    });
    const recover = vi.fn(() => {
      throw new Error("database unavailable");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(
        issueJoinSessionCookie(user, { set, clear: vi.fn() }, recover),
      ).rejects.toMatchObject({ message: JOIN_RECOVERY_FAILURE_MESSAGE });
      expect(log.mock.calls.flat().join(" ")).not.toContain("database unavailable");
    } finally {
      log.mockRestore();
    }
  });
});
