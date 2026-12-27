import { createFileRoute } from "@tanstack/react-router";
import { SettingsInviteManager } from "../components/SettingsInviteManager";
import { SettingsLogoutButton } from "../components/SettingsLogoutButton";
import { SettingsNameForm } from "../components/SettingsNameForm";
import { getMe, listInviteTokens, listMembers } from "../server/auth/fns";

export const Route = createFileRoute("/settings")({
  loader: async () => {
    const me = await getMe();
    const tokens = me.isAdmin ? await listInviteTokens() : [];
    const members = me.isAdmin ? await listMembers() : [];
    return { me, tokens, members };
  },
  component: SettingsPage,
});

function SettingsPage() {
  const { me, tokens, members } = Route.useLoaderData();

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Settings</h1>
        <p className="text-sm text-zinc-400">
          Your name, your session, and for admins the invite links for the group.
        </p>
      </header>

      <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-zinc-200">My name</h2>
        <p className="mt-1 text-xs text-zinc-500">
          This is the name the group sees on votes, flags and ratings.
        </p>
        <SettingsNameForm currentName={me.name} />
      </section>

      <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6">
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
        <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6">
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
