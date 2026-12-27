export const BUDGET_PER_ROUND = 10;
export const PER_GAME_CAP = 5;
export const CARRYOVER_DIVISOR = 2; // floor(points / divisor) on round close
export const NOPE_LIMIT = 2;       // max active flags per member
export const NOPE_BLOCK_THRESHOLD = 2; // flags at/beyond this block a win
export const INVITE_TTL_DAYS = 7;
export const SESSION_TTL_DAYS = 90;
export const MAX_SCREENSHOTS_PER_GAME = 30;
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

export function dataDir(): string {
  return process.env.DATA_DIR ?? "./data";
}
export function sessionSecret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new Error("SESSION_SECRET env required (>= 16 chars)");
  return s;
}
