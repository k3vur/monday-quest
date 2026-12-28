export interface DashboardPickPendingBannerProps {
  isAdmin: boolean;
}

export function DashboardPickPendingBanner({
  isAdmin,
}: DashboardPickPendingBannerProps) {
  return (
    <section
      role="status"
      className="rounded-xl border border-violet-700/60 bg-violet-500/10 p-4"
    >
      <p className="text-sm font-semibold text-violet-200">
        Vote closed — waiting for the admin to confirm the next game.
      </p>
      <p className="mt-2 text-sm text-zinc-400">
        {isAdmin
          ? "Confirm the next game below — it starts playing right away."
          : "The frozen standings are below."}
      </p>
    </section>
  );
}
