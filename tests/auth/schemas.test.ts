import { describe, expect, it } from "vitest";
import { BadRequestError } from "../../src/server/errors";
import { joinInputSchema, schemaValidator } from "../../src/server/auth/schemas";
import { normalizeName } from "../../src/server/auth/users";

describe("schemaValidator", () => {
  it("returns parsed data and marks validation failures as HTTP 400", () => {
    const validator = schemaValidator(joinInputSchema);
    expect(validator["~standard"].validate({ token: " token ", name: " Alex " })).toEqual({
      value: { token: "token", name: "Alex" },
    });

    try {
      validator["~standard"].validate({ token: "", name: "" });
      throw new Error("expected validation to fail");
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestError);
      expect(error).toMatchObject({ status: 400 });
    }
  });
});

describe("normalizeName", () => {
  it("marks expected name failures as HTTP 400", () => {
    expect(() => normalizeName(" ")).toThrowError(BadRequestError);
    try {
      normalizeName("x".repeat(41));
      throw new Error("expected name validation to fail");
    } catch (error) {
      expect(error).toMatchObject({ status: 400 });
    }
  });
});
