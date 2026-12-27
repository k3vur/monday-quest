import { Link } from "@tanstack/react-router";

export function DashboardBetweenGamesBanner() {
  return (
    <section
      role="status"
      className="rounded-xl border border-violet-700/60 bg-violet-500/10 p-4"
    >
      <p className="text-sm font-semibold text-violet-200">
        We&apos;re between games — points count toward the next pick.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link
          to="/swipe"
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-200 transition-colors hover:border-violet-500 hover:text-violet-200"
        >
          Swipe the backlog
        </Link>
      </div>
    </section>
  );
}
