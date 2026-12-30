import { Link } from "@tanstack/react-router";
import logoUrl from "../../public/logo.svg?url";
import { IconLog, IconSettings, IconVote } from "./juice/icons";

const items = [
  { to: "/", label: "Home", Icon: null, isLogo: true },
  { to: "/vote", label: "Vote", Icon: IconVote, isLogo: false },
  { to: "/backlog", label: "Pile of Shame", Icon: IconLog, isLogo: false },
  { to: "/settings", label: "Settings", Icon: IconSettings, isLogo: false },
] as const;

export function Nav() {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 rounded-t-2xl border-t border-zinc-800/60 bg-gradient-to-t from-zinc-950 via-zinc-950 to-zinc-900/80 pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_rgba(0,0,0,0.4)]">
      <div className="flex items-stretch px-1 pt-1">
        {items.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            activeOptions={{ exact: item.to === "/" }}
            aria-label={item.label}
            className="group relative flex flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-2 py-2 text-zinc-400 transition-all duration-200 hover:text-zinc-200 aria-[current=page]:text-violet-300"
            activeProps={{
              className: "bg-violet-500/10 text-violet-300",
            }}
          >
            {item.isLogo ? (
              <img
                src={logoUrl}
                alt=""
                width={28}
                height={28}
                className="h-7 w-7 transition-transform duration-200 group-hover:scale-110"
              />
            ) : (
              <item.Icon className="h-6 w-6 transition-transform duration-200 group-hover:scale-110" />
            )}
            {!item.isLogo && (
              <span className="text-[10px] font-medium leading-tight landscape:hidden">
                {item.label}
              </span>
            )}
            {/* Active indicator dot */}
            <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-violet-400 opacity-0 transition-opacity duration-200 group-aria-[current=page]:opacity-100" />
          </Link>
        ))}
      </div>
    </nav>
  );
}
