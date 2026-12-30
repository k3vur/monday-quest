import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { JUICE } from "./juice/timing";
import { useRouter } from "@tanstack/react-router";
import type { InviteTokenDTO } from "../server/auth/invites";
import type { MemberSummary } from "../server/auth/users";
import {
  clearExpiredTokens,
  createInviteToken,
  createReInviteToken,
} from "../server/auth/fns";
import {
  formatInviteDate,
  inviteStatusDisplay,
  inviteUrl,
  isSetupToken,
} from "./SettingsInviteFormat";
import { clientErrorMessage } from "../lib/errors";

export interface SettingsInviteManagerProps {
  tokens: InviteTokenDTO[];
  members: MemberSummary[];
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    return false;
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "0";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function SettingsInviteManager({ tokens, members }: SettingsInviteManagerProps) {
  const router = useRouter();
  const [origin, setOrigin] = useState("");
  const [createdUrl, setCreatedUrl] = useState<string | null>(null);
  const [createdNote, setCreatedNote] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [reinviting, setReinviting] = useState(false);
  const [memberId, setMemberId] = useState("");
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const expiredCount = tokens.filter((token) => token.status === "expired").length;

  async function createLink() {
    if (creating) return;
    setCreating(true);
    setError(null);
    setCopied(null);
    try {
      const result = await createInviteToken();
      setCreatedUrl(inviteUrl(window.location.origin, result.token));
      setCreatedNote("Share it with someone new. It works once and creates their account.");
      await router.invalidate();
    } catch (err) {
      setError(clientErrorMessage(err, "Could not create an invite link."));
    } finally {
      setCreating(false);
    }
  }

  async function createReInvite() {
    if (reinviting || memberId.length === 0) return;
    setReinviting(true);
    setError(null);
    setCopied(null);
    try {
      const result = await createReInviteToken({ data: { userId: memberId } });
      const member = members.find((candidate) => candidate.id === memberId);
      setCreatedUrl(inviteUrl(window.location.origin, result.token));
      setCreatedNote(
        member
          ? `For ${member.name} to sign back into their account. It works once — send it only to them.`
          : "It works once and signs that member straight back in.",
      );
      await router.invalidate();
    } catch (err) {
      setError(clientErrorMessage(err, "Could not create a re-invite link."));
    } finally {
      setReinviting(false);
    }
  }

  async function clearExpired() {
    if (clearing) return;
    setClearing(true);
    setError(null);
    try {
      await clearExpiredTokens();
      await router.invalidate();
    } catch (err) {
      setError(clientErrorMessage(err, "Could not clear expired invites."));
    } finally {
      setClearing(false);
    }
  }

  async function copy(text: string, key: string) {
    const ok = await copyToClipboard(text);
    if (!ok) {
      setError("Could not copy automatically. Select the link and copy it manually.");
      return;
    }
    setError(null);
    setCopied(key);
  }

  return (
    <section className="space-y-5 rounded-xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-zinc-200">Invite links</h2>
          <p className="text-xs text-zinc-500">
            Single-use links for the group. A plain invite creates a new account; a re-invite
            signs an existing member back in (lost session, cleared cookies). Each link expires 7
            days after it is created.
          </p>
        </div>
        <motion.button whileTap={{ scale: JUICE.pressScale }}
          type="button"
          onClick={createLink}
          disabled={creating}
          className="rounded-lg bg-violet-500 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {creating ? "Creating..." : "Create invite link"}
        </motion.button>
      </div>

      {createdUrl ? (
        <div className="space-y-1.5 rounded-lg border border-violet-700/60 bg-violet-500/10 p-3">
          <p className="text-xs font-semibold text-violet-200">New invite link</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded bg-zinc-950/70 px-2 py-1 text-xs text-zinc-200">
              {createdUrl}
            </code>
            <motion.button whileTap={{ scale: JUICE.pressScale }}
              type="button"
              onClick={() => copy(createdUrl, createdUrl)}
              className="rounded-lg border border-violet-700 bg-violet-500/15 px-2.5 py-1 text-xs font-semibold text-violet-200 transition-colors hover:bg-violet-500/25"
            >
              {copied === createdUrl ? "Copied" : "Copy"}
            </motion.button>
          </div>
          {createdNote ? <p className="text-[11px] text-zinc-400">{createdNote}</p> : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
        <label htmlFor="re-invite-member" className="text-xs font-semibold text-zinc-400">
          Re-invite a member
        </label>
        <select
          id="re-invite-member"
          value={memberId}
          onChange={(event) => setMemberId(event.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-base sm:text-sm text-zinc-200 focus:border-violet-500 focus:outline-none"
        >
          <option value="">Pick a member…</option>
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
              {member.isAdmin ? " (admin)" : ""}
            </option>
          ))}
        </select>
        <motion.button whileTap={{ scale: JUICE.pressScale }}
          type="button"
          onClick={createReInvite}
          disabled={reinviting || memberId.length === 0}
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-semibold text-zinc-300 transition-colors hover:border-violet-500 hover:text-violet-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {reinviting ? "Creating..." : "Create re-invite link"}
        </motion.button>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      ) : null}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
            All invites
          </h3>
          <motion.button whileTap={{ scale: JUICE.pressScale }}
            type="button"
            onClick={clearExpired}
            disabled={clearing || expiredCount === 0}
            className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-semibold text-zinc-300 transition-colors hover:border-violet-500 hover:text-violet-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {clearing
              ? "Clearing..."
              : expiredCount > 0
                ? `Clear expired (${expiredCount})`
                : "Clear expired"}
          </motion.button>
        </div>

        {tokens.length === 0 ? (
          <p className="text-sm text-zinc-500">
            No invite links yet. Create one to bring someone into the group.
          </p>
        ) : (
          <ul className="space-y-2">
            {tokens.map((token) => {
              const display = inviteStatusDisplay(token.status);
              const url = origin ? inviteUrl(origin, token.token) : "";
              return (
                <li
                  key={token.token}
                  className="space-y-2 rounded-lg border border-zinc-800 bg-zinc-950/40 p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${display.className}`}
                    >
                      {display.label}
                    </span>
                    {isSetupToken(token.createdBy) ? (
                      <span className="inline-flex items-center rounded-full border border-zinc-700 bg-zinc-800/60 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                        setup
                      </span>
                    ) : null}
                    {token.reservedForName ? (
                      <span className="inline-flex items-center rounded-full border border-sky-800 bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-sky-300">
                        re-invite · {token.reservedForName}
                      </span>
                    ) : null}
                    <code className="min-w-0 flex-1 truncate text-xs text-zinc-400">
                      {url || `/join/${token.token}`}
                    </code>
                    {token.status === "active" ? (
                      <motion.button whileTap={{ scale: JUICE.pressScale }}
                        type="button"
                        onClick={() =>
                          copy(
                            url || inviteUrl(window.location.origin, token.token),
                            token.token,
                          )
                        }
                        className="rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-xs font-semibold text-zinc-300 transition-colors hover:border-violet-500 hover:text-violet-200"
                      >
                        {copied === token.token ? "Copied" : "Copy"}
                      </motion.button>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                    <span>Created {formatInviteDate(token.createdAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>Expires {formatInviteDate(token.expiresAt)}</span>
                    {token.status === "used" ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Used by {token.usedByName ?? "someone"}</span>
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
