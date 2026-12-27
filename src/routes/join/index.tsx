import { createFileRoute } from "@tanstack/react-router";
import { getJoinStatus } from "../../server/auth/fns";

export const Route = createFileRoute("/join/")({
  loader: () => getJoinStatus({ data: {} }),
  component: JoinIndexPage,
});

function JoinIndexPage() {
  const status = Route.useLoaderData();

  return (
    <section className="mx-auto max-w-md rounded-xl border border-zinc-800 bg-zinc-900/60 p-6">
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Join MondayQuest</h1>
      {status.hasUsers ? (
        <div className="mt-3 space-y-2 text-sm text-zinc-400">
          <p>New here? Ask the group for an invite link and open it to pick your name.</p>
          <p>
            Already a member but signed out (new browser, cleared cookies)? Ask an admin for a
            re-invite link to get straight back into your account.
          </p>
        </div>
      ) : status.envSetupToken ? (
        <div className="mt-3 space-y-2 text-sm text-zinc-400">
          <p>First-time setup is waiting for you.</p>
          <p>
            Open <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-200">/join/&lt;your SETUP_INVITE_TOKEN&gt;</code>{" "}
            to create the first account, which becomes the group admin.
          </p>
        </div>
      ) : (
        <div className="mt-3 space-y-2 text-sm text-zinc-400">
          <p>First-time setup is waiting for you.</p>
          <p>
            The server operator can open <code>setup-invite.txt</code> in the app&apos;s data
            directory to create the first account, which becomes the group admin. The link is not
            printed in server logs.
          </p>
        </div>
      )}
    </section>
  );
}
