import { nanoid } from "nanoid";
import { SETUP_TOKEN_LENGTH } from "./config.ts";

export function newId(): string {
  return nanoid();
}

export function newSetupToken(): string {
  return nanoid(SETUP_TOKEN_LENGTH);
}
