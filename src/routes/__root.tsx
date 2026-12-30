import type { ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { HeadContent, Scripts, createRootRoute, redirect, useRouterState } from "@tanstack/react-router";
import { Nav } from "../components/Nav";
import { PageFade } from "../components/juice/primitives";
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
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { name: "theme-color", content: "#09090b" },
      { title: "MondayQuest" },
    ],
    links: [
      {
        rel: "icon",
        type: "image/svg+xml",
        href: "/logo.svg",
      },
      {
        rel: "apple-touch-icon",
        sizes: "180x180",
        href: "/apple-touch-icon.png",
      },
      {
        rel: "manifest",
        href: "/manifest.webmanifest",
      },
      { rel: "stylesheet", href: appCss },
    ],
  }),
  shellComponent: RootDocument,
});

function RootDocument({ children }: { children: ReactNode }) {
  const isJoin = useRouterState({ select: (s) => s.location.pathname.startsWith("/join") });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body className="min-h-screen bg-zinc-950 text-zinc-100 antialiased">
        <MotionConfig reducedMotion="user">
          {isJoin ? (
            <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">{children}</div>
          ) : (
            <div className="flex min-h-screen flex-col">
              <main className="flex-1 px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-4 landscape:pb-[calc(4rem+env(safe-area-inset-bottom))]">
                <PageFade key={pathname}>{children}</PageFade>
              </main>
              <Nav />
            </div>
          )}
        </MotionConfig>
        <Scripts />
      </body>
    </html>
  );
}
