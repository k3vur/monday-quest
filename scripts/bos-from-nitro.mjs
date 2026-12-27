// Convert the Nitro workers build output (.output) into cf's Build Output
// Specification at .cloudflare/output/v1, so it can be deployed with
// `cf deploy --prebuilt` (cf does not read .output or wrangler.json itself).
//
// The worker config is derived from .output/server/wrangler.json, which
// Nitro generates by merging the root wrangler.jsonc — wrangler.jsonc is the
// single source of truth for bindings, vars, and observability.
//
// Layout written (see @cloudflare/build-output-utils):
//   .cloudflare/output/v1/config.json                      (root config)
//   .cloudflare/output/v1/workers/default/worker.config.json
//   .cloudflare/output/v1/workers/default/bundle/          (<- .output/server)
//   .cloudflare/output/v1/workers/default/assets/          (<- assets.directory)
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const serverDir = join(repo, ".output", "server");
const wranglerConfigPath = join(serverDir, "wrangler.json");
const outputRoot = join(repo, ".cloudflare", "output", "v1");
const workerDir = join(outputRoot, "workers", "default");

if (!existsSync(wranglerConfigPath)) {
	console.error(`Missing ${relative(repo, wranglerConfigPath)} — run \`pnpm build:workers\` first.`);
	process.exit(1);
}
const wranglerConfig = JSON.parse(readFileSync(wranglerConfigPath, "utf8"));

// Bindings + entrypoint handling. Only the wrangler config shapes the Nitro
// build emits are mapped; anything else is reported instead of silently
// dropped.
const env = {};
for (const db of wranglerConfig.d1_databases ?? []) {
	env[db.binding] = { type: "d1", name: db.database_name, id: db.database_id };
}
for (const bucket of wranglerConfig.r2_buckets ?? []) {
	env[bucket.binding] = { type: "r2", name: bucket.bucket_name };
}
for (const ns of wranglerConfig.kv_namespaces ?? []) {
	env[ns.binding] = { type: "kv", id: ns.id };
}
for (const [name, value] of Object.entries(wranglerConfig.vars ?? {})) {
	env[name] = { type: "text", value: String(value) };
}
const unmapped = Object.keys(wranglerConfig).filter(
	(key) =>
		![
			"name",
			"compatibility_date",
			"compatibility_flags",
			"main",
			"assets",
			"d1_databases",
			"r2_buckets",
			"kv_namespaces",
			"vars",
			"observability",
			"rules",
			"no_bundle",
		].includes(key),
);
if (unmapped.length > 0) {
	console.error(`Unmapped keys in ${relative(repo, wranglerConfigPath)}: ${unmapped.join(", ")}`);
	process.exit(1);
}

if (!wranglerConfig.main) {
	console.error("No `main` module in the generated wrangler.json — unexpected Nitro output.");
	process.exit(1);
}

// cf requires Workers Logs to be enabled for `cf observability tail`. The
// setting lives in wrangler.jsonc; fail loudly rather than silently defaulting
// so a missing key cannot regress production log tailing.
if (wranglerConfig.observability?.enabled !== true) {
	console.error(
		`Missing or disabled \`observability.enabled\` in ${relative(repo, wranglerConfigPath)} — add it to wrangler.jsonc.`,
	);
	process.exit(1);
}
const observability = wranglerConfig.observability;

const workerConfig = {
	name: wranglerConfig.name,
	compatibilityDate: wranglerConfig.compatibility_date,
	...(wranglerConfig.compatibility_flags?.length
		? { compatibilityFlags: wranglerConfig.compatibility_flags }
		: {}),
	...(Object.keys(env).length ? { env } : {}),
	observability,
	// Partial manifest: cf infers every .mjs/.js/.map under bundle/ itself.
	manifest: { type: "partial", mainModule: wranglerConfig.main, modules: {} },
};

const assetsDir = wranglerConfig.assets?.directory
	? resolve(serverDir, wranglerConfig.assets.directory)
	: undefined;
if (!assetsDir || !existsSync(assetsDir)) {
	console.error(`Assets directory ${wranglerConfig.assets?.directory ?? "(none)"} not found.`);
	process.exit(1);
}

rmSync(join(repo, ".cloudflare", "output"), { recursive: true, force: true });
mkdirSync(join(workerDir, "bundle"), { recursive: true });
mkdirSync(join(workerDir, "assets"), { recursive: true });

// Bundle: everything except the wrangler config itself (and a .dev.vars that
// local `wrangler dev` may have copied next to the entrypoint — secrets must
// not ship with deploys).
for (const entry of readdirSync(serverDir, { withFileTypes: true })) {
	if (entry.name === "wrangler.json" || entry.name === ".dev.vars") continue;
	cpSync(join(serverDir, entry.name), join(workerDir, "bundle", entry.name), { recursive: true });
}
// Static assets, including Nitro's generated _headers.
cpSync(assetsDir, join(workerDir, "assets"), { recursive: true });

writeFileSync(join(workerDir, "worker.config.json"), JSON.stringify(workerConfig));
writeFileSync(join(outputRoot, "config.json"), JSON.stringify({ buildContext: { isPreview: false } }));
console.log(`Wrote cf Build Output at ${relative(repo, outputRoot)} (${wranglerConfig.main})`);
