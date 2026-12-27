export type InviteStatus = "active" | "used" | "expired";

export interface InviteStatusDisplay {
  label: string;
  className: string;
}

export function inviteStatusDisplay(status: InviteStatus): InviteStatusDisplay {
  switch (status) {
    case "active":
      return {
        label: "Active",
        className: "border-emerald-800 bg-emerald-500/15 text-emerald-300",
      };
    case "used":
      return {
        label: "Used",
        className: "border-violet-700 bg-violet-500/15 text-violet-300",
      };
    case "expired":
      return {
        label: "Expired",
        className: "border-zinc-700 bg-zinc-800/60 text-zinc-400",
      };
  }
}

export function inviteUrl(origin: string, token: string): string {
  const base = origin.endsWith("/") ? origin.slice(0, -1) : origin;
  return `${base}/join/${token}`;
}

export function formatInviteDate(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return "unknown";
  return new Date(ms).toISOString().slice(0, 10);
}

export function isSetupToken(createdBy: string): boolean {
  return createdBy === "setup";
}
