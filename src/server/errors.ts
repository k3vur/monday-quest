export class BadRequestError extends Error {
  readonly status = 400;

  constructor(message = "Invalid input.") {
    super(message);
    this.name = "BadRequestError";
  }
}
