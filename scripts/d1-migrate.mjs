// Apply drizzle migrations (drizzle/0*.sql) to the mondayquest D1 database
// through the cf CLI.
//
//   pnpm d1:migrate:local   -> node scripts/d1-migrate.mjs --local
//   pnpm d1:migrate:remote  -> node scripts/d1-migrate.mjs --remote
//
// The database id is read from wrangler.jsonc (cf d1 commands take the
// database UUID, not the binding name). `cf d1 migrations apply` records
// applied files in the d1_migrations table, so re-running is a no-op. Local
// runs add --local --persist-to .wrangler/state, the same state
// `wrangler dev` reads. cf d1 has no --file option: bulk data imports (data
// migration dumps) still go through `wrangler d1 execute <database>
// --remote --file=...`.
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const local = process.argv.includes("--local");

const id = readFileSync(join(repo, "wrangler.jsonc"), "utf8").match(
	/"database_id"\s*:\s*"([^"]+)"/,
)?.[1];
if (!id || !/^[0-9a-f-]{36}$/.test(id)) {
	console.error("Could not read a D1 database id from wrangler.jsonc.");
	process.exit(1);
}

const args = [
	"d1",
	"migrations",
	"apply",
	id,
	"--dir",
	"drizzle",
	"--table",
	"d1_migrations",
	...(local ? ["--local", "--persist-to", ".wrangler/state"] : []),
];
const result = spawnSync("cf", args, {
	stdio: "inherit",
	cwd: repo,
	shell: false,
	env: process.env,
});
process.exit(result.status ?? 1);
