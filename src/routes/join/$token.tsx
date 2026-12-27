import { createFileRoute } from "@tanstack/react-router";
import { AuthJoinForm } from "../../components/AuthJoinForm";
import { validateInviteToken } from "../../server/auth/fns";

export const Route = createFileRoute("/join/$token")({
  loader: ({ params }) => validateInviteToken({ data: { token: params.token } }),
  component: JoinTokenPage,
});

function JoinTokenPage() {
  const { token } = Route.useParams();
  const validation = Route.useLoaderData();

  return (
    <section className="mx-auto max-w-md rounded-xl border border-zinc-800 bg-zinc-900/60 p-6">
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Join MondayQuest</h1>
      <p className="mt-1 pb-5 text-sm text-zinc-400">
        {validation.reservedName
          ? `Welcome back, ${validation.reservedName}. This link signs you straight back into your account.`
          : "One invite link, one name, and you are in the group backlog."}
      </p>
      {validation.valid ? (
        <AuthJoinForm token={token} reservedName={validation.reservedName} />
      ) : (
        <p role="alert" className="rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-sm text-red-300">
          {validation.message ?? "This invite link is not valid."}
        </p>
      )}
    </section>
  );
}
