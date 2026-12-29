export const BUDGET_PER_ROUND = 10;
export const PER_GAME_CAP = 5;
export const CARRYOVER_DIVISOR = 2; // floor(points / divisor) on round close
export const LOVE_LIMIT = 2;        // max love votes per member per round
export const LOVE_WEIGHT = 2;       // score contribution of a love vote (an ok is 1)
export const HEAT_DIVISOR = 2;      // heat = floor(frozenScore / divisor) on pick confirm
export const NOPE_LIMIT = 2;       // max active flags per member
export const NOPE_BLOCK_THRESHOLD = 2; // flags at/beyond this block a win
export const INVITE_TTL_DAYS = 7;
export const SESSION_TTL_DAYS = 30;
export const MAX_SCREENSHOTS_PER_GAME = 30;
export const MAX_IMPORT_BYTES = 15 * 1024 * 1024;
export const MAX_RAWG_IMAGES_PER_GAME = 6;
export const MAX_RAWG_RESPONSE_BYTES = 1024 * 1024;
export const MAX_REQUEST_BODY_BYTES = 1024 * 1024;
export const MAX_MEDIA_BYTES_TOTAL = 1024 * 1024 * 1024;
export const MAX_GAMES_TOTAL = 1000;
export const MIN_SESSION_SECRET_BYTES = 32;
export const MIN_SETUP_TOKEN_CHARS = 32;
export const SETUP_TOKEN_LENGTH = 48;

export const JOIN_RATE_LIMIT = { capacity: 10, refillPerSecond: 1 / 60 } as const;
export const INVITE_LOOKUP_RATE_LIMIT = { capacity: 60, refillPerSecond: 1 } as const;
export const INVITE_CREATE_RATE_LIMIT = { capacity: 20, refillPerSecond: 1 / 3 } as const;
export const RAWG_SEARCH_RATE_LIMIT = { capacity: 30, refillPerSecond: 1 / 2 } as const;
export const GAME_CREATE_RATE_LIMIT = { capacity: 6, refillPerSecond: 1 / 10 } as const;

export function dataDir(): string {
  return process.env.DATA_DIR ?? "./data";
}
export function sessionSecret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s || new TextEncoder().encode(s).byteLength < MIN_SESSION_SECRET_BYTES) {
    throw new Error(`SESSION_SECRET env required (>= ${MIN_SESSION_SECRET_BYTES} bytes)`);
  }
  return s;
}

const ISO_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export function legacySessionGraceUntil(): number | null {
  const raw = process.env.LEGACY_SESSION_GRACE_UNTIL?.trim();
  if (!raw) return null;
  const match = ISO_TIMESTAMP_PATTERN.exec(raw);
  const timestamp = match ? Date.parse(raw) : Number.NaN;
  if (!match || Number.isNaN(timestamp)) {
    throw new Error("LEGACY_SESSION_GRACE_UNTIL must be a valid ISO timestamp.");
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const zone = match[7] ?? "";
  const zoneHour = zone === "Z" ? 0 : Number(zone.slice(1, 3));
  const zoneMinute = zone === "Z" ? 0 : Number(zone.slice(4, 6));
  const daysInMonth =
    year >= 1000 && month >= 1 && month <= 12
      ? new Date(Date.UTC(year, month, 0)).getUTCDate()
      : 0;
  if (
    year < 1000 ||
    day < 1 ||
    day > daysInMonth ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    zoneHour > 23 ||
    zoneMinute > 59
  ) {
    throw new Error("LEGACY_SESSION_GRACE_UNTIL must be a valid ISO timestamp.");
  }
  return timestamp;
}

export function cookieSecure(): boolean {
  const raw = process.env.COOKIE_SECURE;
  if (raw === undefined || raw === "") return true;
  const value = raw.trim().toLowerCase();
  if (value === "true") return true;
  if (value === "false") return false;
  throw new Error("COOKIE_SECURE env must be 'true' or 'false'");
}

export function trustProxy(): "loopback" | false {
  const raw = process.env.TRUST_PROXY;
  if (raw === undefined || raw === "") return false;
  const value = raw.trim().toLowerCase();
  if (value === "true") return "loopback";
  if (value === "false") return false;
  throw new Error("TRUST_PROXY env must be 'true' or 'false'");
}
