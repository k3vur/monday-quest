import type { ReactNode } from "react";
import { HeadContent, Scripts, createRootRoute, redirect, useRouterState } from "@tanstack/react-router";
import { Nav } from "../components/Nav";
import { getMe } from "../server/auth/fns";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  beforeLoad: async ({ location }) => {
    if (location.pathname.startsWith("/join")) return;
    try {
      await getMe();
    } catch {
      throw redirect({ to: "/join" });
    }
  },
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "MondayQuest" },
    ],
    links: [
      {
        rel: "icon",
        type: "image/svg+xml",
        href: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2064%2064'%3E%3Crect%20width='64'%20height='64'%20rx='14'%20fill='%2309090b'/%3E%3Crect%20x='14'%20y='14'%20width='36'%20height='36'%20rx='8'%20fill='%238b5cf6'/%3E%3Ccircle%20cx='23'%20cy='23'%20r='3.5'%20fill='%2309090b'/%3E%3Ccircle%20cx='41'%20cy='23'%20r='3.5'%20fill='%2309090b'/%3E%3Ccircle%20cx='32'%20cy='32'%20r='3.5'%20fill='%2309090b'/%3E%3Ccircle%20cx='23'%20cy='41'%20r='3.5'%20fill='%2309090b'/%3E%3Ccircle%20cx='41'%20cy='41'%20r='3.5'%20fill='%2309090b'/%3E%3C/svg%3E",
      },
      { rel: "stylesheet", href: appCss },
    ],
  }),
  shellComponent: RootDocument,
});

function RootDocument({ children }: { children: ReactNode }) {
  const isJoin = useRouterState({ select: (s) => s.location.pathname.startsWith("/join") });
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
        {isJoin ? (
          <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">{children}</div>
        ) : (
          <div className="min-h-screen md:flex">
            <Nav />
            <main className="mx-auto w-full min-w-0 max-w-5xl flex-1 px-4 py-6 sm:px-6">{children}</main>
          </div>
        )}
        <Scripts />
      </body>
    </html>
  );
}
