import { Link } from "@tanstack/react-router";
import logoUrl from "../../public/logo.svg?url";
import { IconLog, IconSettings, IconVote } from "./juice/icons";

const items = [
  { to: "/", label: "Home", Icon: null, isLogo: true },
  { to: "/vote", label: "Vote", Icon: IconVote, isLogo: false },
  { to: "/backlog", label: "Quest Log", Icon: IconLog, isLogo: false },
  { to: "/settings", label: "Settings", Icon: IconSettings, isLogo: false },
] as const;

export function Nav() {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 border-t border-zinc-800 bg-zinc-950 pb-[env(safe-area-inset-bottom)]">
      <div className="flex items-stretch">
        {items.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            activeOptions={{ exact: item.to === "/" }}
            aria-label={item.label}
            className="group flex flex-1 flex-col items-center justify-center gap-0.5 px-2 py-2 text-zinc-500 transition-colors hover:text-zinc-300 aria-[current=page]:text-violet-300 landscape:py-1"
            activeProps={{
              className: "bg-violet-500/15 ring-1 ring-inset ring-violet-500/50",
            }}
          >
            {item.isLogo ? (
              <img
                src={logoUrl}
                alt=""
                width={28}
                height={28}
                className="h-7 w-7 landscape:h-6 landscape:w-6"
              />
            ) : (
              <item.Icon className="h-6 w-6 landscape:h-5 landscape:w-5" />
            )}
            {!item.isLogo && (
              <span className="text-[10px] font-medium leading-tight landscape:hidden">
                {item.label}
              </span>
            )}
          </Link>
        ))}
      </div>
    </nav>
  );
}
