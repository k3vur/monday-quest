import { Link } from "@tanstack/react-router";
import logoUrl from "../../public/logo.svg?url";

const items = [
  { to: "/", label: "Dashboard" },
  { to: "/vote", label: "Vote" },
  { to: "/backlog", label: "Scores" },
  { to: "/settings", label: "Settings" },
] as const;

export function Nav() {
  return (
    <header className="border-b border-zinc-800 bg-zinc-950 md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:border-r md:border-b-0">
      <div className="px-4 py-4 md:px-5 md:py-7">
        <Link
          to="/"
          className="text-xl font-bold tracking-tight text-zinc-100 md:text-2xl"
        >
          <span className="text-[0.82em] tracking-tight text-zinc-300">Monday</span>
          <img
            src={logoUrl}
            alt=""
            width={28}
            height={28}
            className="inline-block h-[1.1em] w-[1.1em] shrink-0 align-[-0.12em] mr-[-0.09em]"
          />
          <span className="text-violet-500 [-webkit-text-stroke:0.12em_#18181b] [paint-order:stroke_fill]">uest</span>
        </Link>
      </div>
      <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-visible md:px-3 md:pb-0">
        {items.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            activeOptions={{ exact: item.to === "/" }}
            className="shrink-0 rounded-lg px-3 py-2 text-sm font-medium text-zinc-400 transition-colors hover:bg-zinc-900 hover:text-zinc-100"
            activeProps={{ className: "bg-violet-500/15 text-violet-300" }}
          >
            {item.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
