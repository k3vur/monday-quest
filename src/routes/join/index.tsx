import { createFileRoute } from "@tanstack/react-router";
import { getJoinStatus } from "../../server/auth/fns";

export const Route = createFileRoute("/join/")({
  loader: () => getJoinStatus({ data: {} }),
  component: JoinIndexPage,
});

function Logo({ className = "h-24 w-24" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#09090b" />
      <rect x="14" y="14" width="36" height="36" rx="8" fill="#8b5cf6" />
      <circle cx="23" cy="23" r="3.5" fill="#09090b" />
      <circle cx="41" cy="23" r="3.5" fill="#09090b" />
      <circle cx="32" cy="32" r="3.5" fill="#09090b" />
      <circle cx="23" cy="41" r="3.5" fill="#09090b" />
      <circle cx="41" cy="41" r="3.5" fill="#09090b" />
    </svg>
  );
}

function JoinIndexPage() {
  const status = Route.useLoaderData();

  if (status.hasUsers) {
    return (
      <section className="flex flex-col items-center text-center">
        <Logo />
        <h1 className="mt-6 text-4xl font-bold tracking-tight text-zinc-100 sm:text-5xl">
          Monday<span className="text-violet-500">Quest</span>
        </h1>
        <p className="mt-4 text-lg text-zinc-400">Ask Kevin for access.</p>
      </section>
    );
  }

  return (
    <section className="w-full max-w-md rounded-xl border border-zinc-800 bg-zinc-900/60 p-6">
      <div className="flex flex-col items-center text-center">
        <Logo className="h-16 w-16" />
        <h1 className="mt-4 text-2xl font-semibold tracking-tight text-zinc-100">
          Monday<span className="text-violet-500">Quest</span>
        </h1>
      </div>
      <div className="mt-5 space-y-2 text-sm text-zinc-400">
        {status.envSetupToken ? (
          <>
            <p>First-time setup is waiting for you.</p>
            <p>
              Open{" "}
              <code className="rounded bg-zinc-800 px-1 py-0.5 text-zinc-200">
                /join/&lt;your SETUP_INVITE_TOKEN&gt;
              </code>{" "}
              to create the first account, which becomes the group admin.
            </p>
          </>
        ) : (
          <>
            <p>First-time setup is waiting for you.</p>
            <p>
              The server operator can open <code>setup-invite.txt</code> in the app&apos;s data
              directory to create the first account, which becomes the group admin. The link is not
              printed in server logs.
            </p>
          </>
        )}
      </div>
    </section>
  );
}
