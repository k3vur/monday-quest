// Apply the drizzle migrations (drizzle/0*.sql, in filename order) to the
// mondayquest D1 database through the cf CLI.
//
//   pnpm d1:migrate:local   -> node scripts/d1-migrate.mjs --local
//   pnpm d1:migrate:remote  -> node scripts/d1-migrate.mjs --remote
//
// The database id is parsed from cloudflare.config.ts (cf d1 commands take
// the database UUID, not the binding name). Local runs write miniflare state
// under .wrangler/state (same layout wrangler dev reads); remote runs hit
// the real database. cf d1 has no --file option, so each file is passed via
// --sql; for bulk imports (data migration dumps) use
// `wrangler d1 execute <database> --remote --file=...` instead, which is
// what Cloudflare recommends for large files.
import { readdirSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const local = process.argv.includes("--local");

const id = readFileSync(join(repo, "cloudflare.config.ts"), "utf8").match(
	/id:\s*"([^"]+)"/,
)?.[1];
if (!id || !/^[0-9a-f-]{36}$/.test(id)) {
	console.error("Could not read a D1 database id from cloudflare.config.ts.");
	process.exit(1);
}

const files = readdirSync(join(repo, "drizzle"))
	.filter((name) => /^0.*\.sql$/.test(name))
	.sort();
if (files.length === 0) {
	console.error("No drizzle/0*.sql migrations found.");
	process.exit(1);
}

for (const file of files) {
	console.log(`Applying ${file} to ${local ? "local" : "remote"} D1 (${id})`);
	const result = spawnSync(
		"cf",
		local
			? [
					"d1",
					"raw",
					id,
					"--local",
					// .wrangler/state is wrangler dev's default local state root;
					// pointing cf at it keeps migrations and the dev server on
					// the same database.
					"--persist-to",
					".wrangler/state",
					`--sql=${readFileSync(join(repo, "drizzle", file), "utf8")}`,
				]
			: ["d1", "query", id, `--sql=${readFileSync(join(repo, "drizzle", file), "utf8")}`],
		{ stdio: "inherit", cwd: repo, shell: false, env: process.env },
	);
	if (result.status !== 0) {
		console.error(`Migration ${file} failed (exit ${result.status}).`);
		process.exit(result.status ?? 1);
	}
}
console.log(`Done: ${files.length} migration(s) applied.`);
