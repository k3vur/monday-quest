import { z } from "zod";
import { BadRequestError } from "../errors.ts";

export const nameSchema = z
  .string()
  .trim()
  .min(1, "Please pick a name.")
  .max(40, "Name must be 40 characters or fewer.");

export const tokenSchema = z
  .string()
  .trim()
  .min(1, "Invite token is required.")
  .max(128, "Invite token is too long.");

export const joinInputSchema = z.object({
  token: tokenSchema,
  name: nameSchema,
});

export const updateNameInputSchema = z.object({
  name: nameSchema,
});

export const tokenInputSchema = z.object({
  token: tokenSchema,
});

export const reInviteInputSchema = z.object({
  userId: z.string().trim().min(1, "Pick a member to re-invite."),
});

export const emptyInputSchema = z.object({}).optional();

export function schemaValidator<TSchema extends z.ZodType>(schema: TSchema) {
  const validate = (value: unknown) => {
    const result = schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestError(result.error.issues[0]?.message ?? "Invalid input.");
    }
    return { value: result.data };
  };
  return {
    "~standard": {
      version: 1 as const,
      vendor: "games-backlog",
      validate,
      types: undefined as unknown as {
        input: z.input<TSchema>;
        output: z.output<TSchema>;
      },
    },
  };
}
