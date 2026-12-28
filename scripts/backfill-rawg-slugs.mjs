// Backfill games.rawg_slug for games that already have a rawg_id but no slug
// (rows created before the slug column existed). Fetches each game's slug
// from the RAWG API and applies it to the local sqlite database; also writes
// the equivalent UPDATE statements to a .sql file so a D1 (production)
// database can be updated with:
//
//   pnpm exec wrangler d1 execute <database-id> --remote --file=<out.sql>
//
// Usage:
//   node --env-file-if-exists=.env scripts/backfill-rawg-slugs.mjs
//     [--ids 3498,361]   only these RAWG ids (default: all missing slugs)
//     [--dry-run]        fetch slugs and write the SQL file, but do not
//                        touch the local database
//     [--out <file>]     SQL output path (default: ./rawg-slug-backfill.sql)
//
// Requires RAWG_API_KEY in the environment. The local database path follows
// DATA_DIR (default ./data), same as the dev server.
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const argv = process.argv.slice(2);
const dryRun = argv.includes("--dry-run");
const outIndex = argv.indexOf("--out");
const outFile =
	outIndex !== -1 && argv[outIndex + 1]
		? resolve(argv[outIndex + 1])
		: resolve("rawg-slug-backfill.sql");
const idsIndex = argv.indexOf("--ids");
const onlyIds =
	idsIndex !== -1 && argv[idsIndex + 1]
		? new Set(
				argv[idsIndex + 1]
					.split(",")
					.map((value) => Number.parseInt(value.trim(), 10))
					.filter((value) => Number.isSafeInteger(value) && value > 0),
			)
		: null;

const apiKey = process.env.RAWG_API_KEY?.trim();
if (!apiKey) {
	console.error("RAWG_API_KEY is not set. Put it in .env or the environment.");
	process.exit(1);
}

const dataDir = resolve(process.env.DATA_DIR ?? "./data");
const dbPath = join(dataDir, "app.db");

const { default: Database } = await import("better-sqlite3");
const db = new Database(dbPath, { fileMustExist: true });

const rows = db
	.prepare(
		"SELECT id, rawg_id, title FROM games WHERE rawg_id IS NOT NULL AND rawg_slug IS NULL ORDER BY rawg_id",
	)
	.all()
	.filter((row) => onlyIds === null || onlyIds.has(row.rawg_id));

if (rows.length === 0) {
	console.log("No games need a slug backfill.");
	db.close();
	process.exit(0);
}

console.log(`Fetching slugs for ${rows.length} game(s) from RAWG...`);

const statements = [];
const update = dryRun
	? null
	: db.prepare("UPDATE games SET rawg_slug = ? WHERE id = ?");

let failures = 0;
for (const row of rows) {
	const url = `https://api.rawg.io/api/games/${row.rawg_id}?key=${apiKey}`;
	let slug = null;
	try {
		const response = await fetch(url, {
			redirect: "manual",
			signal: AbortSignal.timeout(8000),
			headers: { accept: "application/json" },
		});
		if (response.ok) {
			const body = await response.json();
			if (typeof body?.slug === "string" && /^[a-z0-9-]{1,128}$/.test(body.slug)) {
				slug = body.slug;
			}
		}
	} catch {
		slug = null;
	}
	if (slug === null) {
		failures += 1;
		console.error(`  ✗ ${row.title} (rawgId ${row.rawg_id}, game ${row.id}): no usable slug`);
		continue;
	}
	const escaped = slug.replace(/'/g, "''");
	statements.push(
		`UPDATE games SET rawg_slug = '${escaped}' WHERE id = '${row.id.replace(/'/g, "''")}'; -- ${row.title}`,
	);
	if (update) update.run(slug, row.id);
	console.log(`  ✓ ${row.title} -> ${slug}`);
}

db.close();

writeFileSync(outFile, `-- rawg_slug backfill (${new Date().toISOString()})\n${statements.join("\n")}\n`);
console.log(`\nWrote ${statements.length} UPDATE statement(s) to ${outFile}`);
console.log(
	"Apply to D1 with: pnpm exec wrangler d1 execute <database-id> --remote --file="
		+ outFile,
);
if (dryRun) console.log("Dry run: the local database was not modified.");
if (failures > 0) {
	console.error(`${failures} game(s) could not be fetched — re-run to retry them.`);
	process.exitCode = 1;
}
