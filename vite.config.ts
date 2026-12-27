import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";

export default defineConfig(({ mode }) => {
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
    plugins: [
      nitro({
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
