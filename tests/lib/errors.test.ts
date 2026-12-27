import { describe, expect, it } from "vitest";
import { CLIENT_ERROR_HEADER, clientErrorMessage } from "../../src/lib/errors";

describe("clientErrorMessage", () => {
  it("preserves ordinary Error messages", () => {
    expect(clientErrorMessage(new Error("Visible message"), "Fallback")).toBe("Visible message");
  });

  it("decodes expected Response error headers and handles fallbacks", () => {
    const response = new Response("rate limited", {
      status: 429,
      headers: {
        [CLIENT_ERROR_HEADER]: encodeURIComponent("Try again in 7 seconds — later."),
      },
    });
    expect(clientErrorMessage(response, "Fallback")).toBe("Try again in 7 seconds — later.");
    expect(clientErrorMessage(new Response(null, { status: 500 }), "Fallback")).toBe("Fallback");
    expect(clientErrorMessage(null, "Fallback")).toBe("Fallback");
  });
});
