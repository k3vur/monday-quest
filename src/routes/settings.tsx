import { createFileRoute } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { SettingsInviteManager } from "../components/SettingsInviteManager";
import { SettingsLogoutButton } from "../components/SettingsLogoutButton";
import { SettingsNameForm } from "../components/SettingsNameForm";
import { PageHeader } from "../components/PageHeader";
import { meQueryOptions } from "../lib/queries";
import { listInviteTokens, listMembers } from "../server/auth/fns";

export const Route = createFileRoute("/settings")({
  loader: async ({ context }) => {
    await context.queryClient.query({ ...meQueryOptions, staleTime: "static" });
  },
  component: SettingsPage,
});

function SettingsPage() {
  const { data: me } = useSuspenseQuery(meQueryOptions);
  const [tokens, setTokens] = useState<Awaited<ReturnType<typeof listInviteTokens>>>([]);
  const [members, setMembers] = useState<Awaited<ReturnType<typeof listMembers>>>([]);

  // Admin-only data loaded client-side (not critical for initial render)
  useEffect(() => {
    if (!me.isAdmin) return;
    Promise.all([listInviteTokens({ data: {} }), listMembers({ data: {} })]).then(
      ([t, m]) => {
        setTokens(t);
        setMembers(m);
      },
    );
  }, [me.isAdmin]);

  return (
    <div className="space-y-6">
      <PageHeader title="Settings" />
      <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
        <h2 className="text-sm font-semibold text-zinc-200">My name</h2>
        <p className="mt-1 text-xs text-zinc-500">
          This is the name the group sees on votes and flags.
        </p>
        <SettingsNameForm currentName={me.name} />
      </section>

      <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
        <h2 className="text-sm font-semibold text-zinc-200">Session</h2>
        <p className="mt-1 text-xs text-zinc-500">
          Signed in as <span className="font-semibold text-zinc-300">{me.name}</span>. Logging out
          clears this browser&apos;s session; you will need a re-invite link from an admin to get
          back in.
        </p>
        <div className="mt-4">
          <SettingsLogoutButton />
        </div>
      </section>

      {me.isAdmin ? (
        <SettingsInviteManager tokens={tokens} members={members} />
      ) : (
        <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
          <h2 className="text-sm font-semibold text-zinc-200">Invites</h2>
          <p className="mt-1 text-sm text-zinc-400">
            Invite links are managed by an admin. Ask them for a link to bring someone new into the
            group.
          </p>
        </section>
      )}
    </div>
  );
}
