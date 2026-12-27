import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";

export default defineConfig(({ mode }) => {
  const isWorkersBuild = process.env.NITRO_PRESET === "cloudflare_module";
  const connectSrc = mode === "development" ? "'self' ws: wss:" : "'self'";
  const contentSecurityPolicy = [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://i.ytimg.com https://media.rawg.io",
    "font-src 'self' data:",
    `connect-src ${connectSrc}`,
    "frame-src https://www.youtube-nocookie.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");

  return {
    resolve: { tsconfigPaths: true },
    server: { port: Number(process.env.PORT ?? 3000) },
    // Workers build: bake the driver literal into the bundle so Rollup can
    // dead-code-eliminate the better-sqlite3 / node:fs sqlite branch. Non-
    // workers builds keep runtime DB_DRIVER selection (see src/server/db/client.ts).
    ...(isWorkersBuild
      ? {
          define: { "process.env.DB_DRIVER": JSON.stringify("d1") },
          // The define above folds the client.ts ternary down to createD1Db(),
          // leaving the sqlite driver modules unreachable. Statements in those
          // modules still look side-effectful to Rolldown (their top-level
          // better-sqlite3 / migrator imports), so mark them side-effect-free
          // for this build to drop the whole branch (and the native module).
          build: {
            rolldownOptions: {
              treeshake: {
                moduleSideEffects: [
                  {
                    test: /[\\/]src[\\/]server[\\/]db[\\/](?:client\.sqlite|migrate)\.ts$/,
                    sideEffects: false,
                  },
                  { test: /[\\/]better-sqlite3[\\/]/, sideEffects: false },
                  { test: /drizzle-orm[\\/]better-sqlite3/, sideEffects: false },
                ],
              },
            },
          },
        }
      : {}),
    plugins: [
      nitro({
        ...(isWorkersBuild ? { preset: "cloudflare_module" } : {}),
        plugins: ["./src/server/auth/bootstrap.ts"],
        serverEntry: { handler: "./src/server/entry.ts" },
        routeRules: {
          "/**": {
            headers: {
              "Content-Security-Policy": contentSecurityPolicy,
              "Strict-Transport-Security": "max-age=31536000",
              "X-Content-Type-Options": "nosniff",
              "X-Frame-Options": "DENY",
              "Referrer-Policy": "no-referrer",
              "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
            },
          },
        },
      }),
      tailwindcss(),
      tanstackStart(),
      viteReact(),
    ],
  };
});
