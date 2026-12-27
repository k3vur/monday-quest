// Cloudflare `cf` CLI config for mondayquest. This is the config the cf CLI
// reads (it does not read wrangler.jsonc); Nitro still merges the root
// wrangler.jsonc into the Build Output it emits, so keep wrangler.jsonc in
// sync with this file (same name, compatibility date, bindings, and vars).
//
// Deploys are prebuilt: `pnpm deploy:workers` runs the Nitro workers build,
// converts its .output tree into cf's Build Output Specification at
// .cloudflare/output/v1 (scripts/bos-from-nitro.mjs), then deploys it with
// `cf deploy --prebuilt`. The entrypoint below points at the prebuilt main
// module inside that build.
import { bindings, defineConfig } from "cf/config";

export default defineConfig({
	worker: {
		name: "mondayquest",
		compatibilityDate: "2026-12-17",
		// Main module of the prebuilt workers build (pnpm build:workers).
		entrypoint: ".output/server/index.mjs",
		// Required for `cf observability tail --worker mondayquest`.
		observability: { enabled: true },
		env: {
			// Non-secret runtime configuration. SESSION_SECRET and
			// SETUP_INVITE_TOKEN are SECRETS: set them with
			// `cf workers secrets update <NAME> --worker mondayquest`
			// (production) or a gitignored `.dev.vars` file (local dev),
			// never in this file.
			COOKIE_SECURE: bindings.text("true"),
			PUBLIC_URL: bindings.text(""),
			// Placeholder id below: after provisioning the database with
			// `cf d1 create mondayquest`, replace it with the printed uuid
			// (and make the same change in wrangler.jsonc).
			DB: bindings.d1({
				name: "mondayquest",
				id: "e97fe23d-a862-4e25-9889-af02e39229af",
			}),
			MEDIA: bindings.r2({
				name: "mondayquest-media",
			}),
		},
	},
});
