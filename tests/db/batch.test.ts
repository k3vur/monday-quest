import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb } from "../helpers/db";
import { runBatch } from "../../src/server/db/batch";
import { appCounters } from "../../src/server/db/schema";

describe("runBatch", () => {
  it("runs statements in order and persists them", async () => {
    const db = createTestDb();

    await runBatch(db, [
      db.insert(appCounters).values({ name: "first", value: 1 }),
      db.update(appCounters).set({ value: 5 }).where(eq(appCounters.name, "first")),
      db.insert(appCounters).values({ name: "second", value: 2 }),
    ]);

    const rows = await db.select().from(appCounters).all();
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.name === "first")?.value).toBe(5);
    expect(rows.find((row) => row.name === "second")?.value).toBe(2);
  });

  it("rolls back earlier statements when a later statement fails", async () => {
    const db = createTestDb();
    await db.insert(appCounters).values({ name: "existing", value: 10 }).run();

    await expect(
      runBatch(db, [
        db.insert(appCounters).values({ name: "temp", value: 1 }),
        db.update(appCounters).set({ value: 99 }).where(eq(appCounters.name, "existing")),
        db.insert(appCounters).values({ name: "existing", value: 2 }),
      ]),
    ).rejects.toThrow();

    const rows = await db.select().from(appCounters).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe("existing");
    expect(rows[0]?.value).toBe(10);
  });
});
