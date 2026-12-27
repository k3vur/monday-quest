export const CLIENT_ERROR_HEADER = "x-games-backlog-error";

export function clientErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Response) {
    const encoded = error.headers.get(CLIENT_ERROR_HEADER);
    if (encoded) {
      try {
        return decodeURIComponent(encoded);
      } catch {
        return fallback;
      }
    }
    return error.statusText || fallback;
  }
  if (error instanceof Error) return error.message;
  return fallback;
}
