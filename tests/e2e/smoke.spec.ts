import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { fromJSON, toCrossJSON } from "seroval";
import type { RawgGameResult } from "../../src/server/rawg/schemas";

interface E2eState {
  baseUrl: string;
  setupToken: string;
  setupUrl: string;
  dataDir: string;
  pid: number;
}

const state = JSON.parse(
  readFileSync(join(tmpdir(), "mondayquest-e2e-state.json"), "utf-8"),
) as E2eState;
const serverManifest = readFileSync(
  join(process.cwd(), ".output/server/_ssr/ssr.mjs"),
  "utf8",
);

function serverFnId(name: string): string {
  const match = serverManifest.match(
    new RegExp(`"([a-f0-9]{64})":\\s*\\{\\s*functionName: "${name}_createServerFn_handler"`),
  );
  if (!match) throw new Error(`Missing server function id for ${name}`);
  return match[1]!;
}

let adminContext: BrowserContext;
let memberContext: BrowserContext;
let admin: Page;
let member: Page;
let auroraId = "";

const DOOM = "Doom Scaffold";
const AURORA = "Aurora Drift";
const PIXEL = "Pixel Farm Sim";

async function joinViaToken(page: Page, token: string, name: string): Promise<void> {
  await page.goto(`/join/${token}`);
  await page.fill('input[name="name"]', name);
  await page.getByRole("button", { name: "Join", exact: true }).click();
  await page.waitForURL("/");
  await page.goto("/settings");
  await expect(page.getByText(`Signed in as ${name}`)).toBeVisible();
}

let rawgIdCounter = 900001;

const DECOY = "Placeholder Quest";

// The e2e server runs without RAWG_API_KEY, so the search server function is
// mocked at the network layer: it echoes the query back as a match alongside a
// decoy result. Requests and responses use the seroval wire format TanStack
// Start speaks.
async function mockRawgSearch(page: Page): Promise<void> {
  const searchId = serverFnId("searchGamesExternal");
  await page.route(new RegExp(`/_serverFn/${searchId}(\\?|$)`), async (route) => {
    const payloadParam = new URL(route.request().url()).searchParams.get("payload");
    const payload = payloadParam
      ? fromJSON<{ data?: { query?: string } }>(JSON.parse(payloadParam))
      : {};
    const query = payload.data?.query ?? "Game";
    const results: RawgGameResult[] = [
      { rawgId: rawgIdCounter++, title: query, slug: null, released: null, coverUrl: null, platforms: [] },
      { rawgId: rawgIdCounter++, title: DECOY, slug: null, released: null, coverUrl: null, platforms: [] },
    ];
    await route.fulfill({
      status: 200,
      headers: { "content-type": "application/json", "x-tss-serialized": "true" },
      body: JSON.stringify(toCrossJSON({ result: results })),
    });
  });
}

async function createGame(
  page: Page,
  title: string,
  pitch: string,
  trailer?: string,
): Promise<string> {
  await mockRawgSearch(page);
  await page.goto("/games/new");
  await page.getByLabel("Search RAWG").fill(title);
  await page.getByRole("button", { name: title }).click();

  // Selecting a match replaces the results list with the confirm panel.
  await expect(page.getByRole("button", { name: DECOY })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "← Change selection" })).toBeVisible();
  await expect(page.locator('input[name="title"]')).toHaveCount(0);
  await expect(page.locator('input[name="trailer"]')).toBeVisible();

  // Changing the selection brings the results list back.
  await page.getByRole("button", { name: "← Change selection" }).click();
  await expect(page.getByRole("button", { name: DECOY })).toBeVisible();
  await page.getByRole("button", { name: title }).click();
  await expect(page.getByRole("button", { name: DECOY })).toHaveCount(0);

  await page.fill('textarea[name="pitch"]', pitch);
  if (trailer !== undefined) {
    await page.fill('input[name="trailer"]', trailer);
  }
  await page.getByRole("button", { name: "Add to backlog" }).click();
  await page.waitForURL(
    (url) => url.pathname.startsWith("/games/") && url.pathname !== "/games/new",
  );
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  return page.url().split("/").pop() as string;
}

function backlogCard(page: Page, title: string) {
  return page.locator("article").filter({ hasText: title });
}

function voteRow(page: Page, title: string) {
  return page.getByRole("listitem").filter({ hasText: title });
}

test.describe.serial("mondayquest smoke", () => {
  test("first admin joins via the boot setup invite link", async ({ browser }) => {
    adminContext = await browser.newContext();
    admin = await adminContext.newPage();
    await joinViaToken(admin, state.setupToken, "Alex");
    await expect(admin.locator("nav a")).toHaveCount(4);
    await expect(admin.locator('nav a[aria-label="Home"]')).toBeVisible();
    await expect(admin.locator('nav a[aria-label="Vote"]')).toBeVisible();
    await expect(admin.locator('nav a[aria-label="Pile of Shame"]')).toBeVisible();
    await expect(admin.locator('nav a[aria-label="Settings"]')).toBeVisible();
    const sessionCookie = (await adminContext.cookies()).find(
      (cookie) => cookie.name === "gb_session",
    );
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.secure).toBe(false);
    expect(existsSync(join(state.dataDir, "setup-invite.txt"))).toBe(false);
  });

  test("serves security headers on public pages", async () => {
    const response = await admin.request.get("/join");
    expect(response.ok()).toBe(true);
    expect(response.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(response.headers()["strict-transport-security"]).toContain("max-age=31536000");
    expect(response.headers()["x-content-type-options"]).toBe("nosniff");
    expect(response.headers()["x-frame-options"]).toBe("DENY");
    expect(response.headers()["referrer-policy"]).toBe("no-referrer");
    expect(response.headers()["permissions-policy"]).toContain("camera=()");
  });

  test("rejects cross-origin server function requests", async () => {
    const response = await admin.request.post(`/_serverFn/${serverFnId("joinWithInvite")}`, {
      headers: {
        Origin: "https://attacker.invalid",
        "x-tsr-serverfn": "true",
      },
      data: { data: { token: "invalid", name: "Evil" } },
    });
    expect(response.status()).toBe(403);
    expect(await response.text()).toBe("Forbidden");
  });

  test("rejects request bodies over the global size cap", async () => {
    const response = await admin.request.post(`/_serverFn/${serverFnId("joinWithInvite")}`, {
      headers: {
        Origin: state.baseUrl,
        "x-tsr-serverfn": "true",
      },
      data: { data: { token: "x".repeat(1024 * 1024), name: "Evil" } },
    });
    expect(response.status()).toBe(413);
  });

  test("admin creates an invite link and a second member joins", async ({ browser }) => {
    await admin.goto("/settings");
    await admin.getByRole("button", { name: "Create invite link" }).click();
    await expect(admin.getByText("New invite link")).toBeVisible();
    const createdUrl = await admin
      .locator("code")
      .filter({ hasText: "/join/" })
      .first()
      .textContent();
    expect(createdUrl).toContain("/join/");
    const token = createdUrl?.split("/join/").pop() as string;

    memberContext = await browser.newContext();
    member = await memberContext.newPage();
    await joinViaToken(member, token, "Sam");
  });

  test("the add screen offers only the RAWG search", async () => {
    await admin.goto("/games/new");
    await expect(admin.getByLabel("Search RAWG")).toBeVisible();
    await expect(admin.locator('input[name="title"]')).toHaveCount(0);
    await expect(admin.locator('input[name="trailer"]')).toHaveCount(0);
    await expect(admin.locator("textarea")).toHaveCount(0);
    await expect(admin.getByRole("button", { name: "Add to backlog" })).toHaveCount(0);
    await expect(
      admin.getByText(/Type at least 2 characters to search RAWG/),
    ).toBeVisible();

    await admin.getByLabel("Search RAWG").fill("had");
    await expect(admin.getByText(/RAWG search is disabled/)).toBeVisible();
    await expect(admin.locator("textarea")).toHaveCount(0);
  });

  test("both members add games through RAWG and edit details without manual uploads", async () => {
    const doomId = await createGame(
      admin,
      DOOM,
      "Co-op tower defense where the scaffold is also the boss.",
    );
    expect(doomId).toBeTruthy();
    auroraId = await createGame(
      admin,
      AURORA,
      "Chill exploration platformer with a synth soundtrack.",
    );
    const pixelId = await createGame(
      member,
      PIXEL,
      "Farming sim where every crop is a tiny roguelike.",
      "https://youtu.be/dQw4w9WgXcQ",
    );
    expect(pixelId).toBeTruthy();
    // The trailer added at create time renders on the detail page right away.
    await expect(member.getByRole("button", { name: "Play trailer" })).toBeVisible();

    // The creator can add a member pitch on their own game, too.
    const memberPitchList = member.locator("section", { hasText: "Pitches" }).locator("ul");
    await member.getByLabel("Add your pitch").fill("Creator's second angle.");
    await member.getByRole("button", { name: "Add pitch" }).click();
    await expect(memberPitchList.getByText("Creator's second angle.")).toBeVisible();
    // One pitch per person: the add form is gone once you have pitched.
    await expect(member.getByLabel("Add your pitch")).toHaveCount(0);

    // A member can pitch a game they did not add; the suggester's own pitch
    // stays separate above the member pitches.
    await admin.goto(`/games/${pixelId}`);
    await expect(admin.getByText(/Suggester's pitch/)).toBeVisible();
    const adminPitchList = admin.locator("section", { hasText: "Pitches" }).locator("ul");
    await expect(adminPitchList.getByText("Creator's second angle.")).toBeVisible();
    await admin.getByLabel("Add your pitch").fill("Alex pitching Sam's game.");
    await admin.getByRole("button", { name: "Add pitch" }).click();
    await expect(adminPitchList.getByText("Alex pitching Sam's game.")).toBeVisible();

    await admin.goto(`/games/${auroraId}/edit`);
    await expect(admin.locator('input[name="title"]')).toHaveValue(AURORA);
    await expect(admin.locator('input[type="file"]')).toHaveCount(0);
    await expect(admin.getByRole("heading", { name: "Screenshots" })).toBeVisible();

    await admin.fill('input[name="trailer"]', "https://youtu.be/dQw4w9WgXcQ");
    await admin.getByRole("button", { name: "Save changes" }).click();
    await admin.waitForURL(new RegExp(`/games/${auroraId}$`));
    await expect(admin.getByRole("button", { name: "Play trailer" })).toBeVisible();
    await expect(admin.locator('img[alt="Game screenshot"]')).toHaveCount(0);

    await admin.goto("/backlog");
    // The header's primary action is "+ Add game"; the loves-left chip and
    // the Vote button no longer live on this page.
    await expect(admin.getByRole("link", { name: "+ Add game" })).toBeVisible();
    await expect(admin.getByText("Loves left")).toHaveCount(0);
    const auroraCard = backlogCard(admin, AURORA);
    await expect(auroraCard).toBeVisible();
    // Every game on this page is backlog status, so the status pill is redundant.
    await expect(auroraCard.getByText("Backlog", { exact: true })).toHaveCount(0);
    // The scores page is read-only: voting lives on the vote page.
    await expect(
      auroraCard.getByRole("button", { name: "♥ Love" }),
    ).toHaveCount(0);
    await expect(auroraCard.getByRole("button", { name: "Like", exact: true })).toHaveCount(0);
  });

  test("both vote on the vote page; two nopes block the top game", async () => {
    await admin.goto("/vote");
    await expect(admin.locator('nav a[aria-label="Vote"]')).toHaveClass(/bg-violet-500\/10/);
    await expect(admin.locator('nav a[aria-label="Pile of Shame"]')).not.toHaveClass(/bg-violet-500\/10/);
    await expect(admin.getByText("You have 2 of 2 loves left — likes are unlimited.")).toBeVisible();

    await voteRow(admin, DOOM).getByRole("button", { name: "♥ Love" }).click();
    await expect(voteRow(admin, DOOM).getByRole("button", { name: "♥ Love" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(admin.getByText("You have 1 of 2 loves left — likes are unlimited.")).toBeVisible();

    await voteRow(admin, AURORA).getByRole("button", { name: "♥ Love" }).click();
    await expect(
      voteRow(admin, AURORA).getByRole("button", { name: "♥ Love" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(admin.getByText("You have 0 of 2 loves left — likes are unlimited.")).toBeVisible();

    // Likes are unlimited even with both loves spent.
    await voteRow(admin, PIXEL).getByRole("button", { name: "Like", exact: true }).click();
    await expect(
      voteRow(admin, PIXEL).getByRole("button", { name: "Like", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");

    // The love limit is spent — the third game's Love button is disabled with
    // the maxed hint.
    const thirdLove = voteRow(admin, PIXEL).getByRole("button", { name: "♥ Love" });
    await expect(thirdLove).toBeDisabled();
    await expect(thirdLove).toHaveAttribute("title", "Loves used");

    await member.goto("/vote");
    await voteRow(member, DOOM).getByRole("button", { name: "Like", exact: true }).click();
    await expect(
      voteRow(member, DOOM).locator('[role="progressbar"]'),
    ).toHaveAttribute("aria-valuenow", "3");
    await voteRow(member, AURORA).getByRole("button", { name: "Like", exact: true }).click();
    await expect(
      voteRow(member, AURORA).locator('[role="progressbar"]'),
    ).toHaveAttribute("aria-valuenow", "3");

    await voteRow(member, DOOM).getByRole("button", { name: /Nope|Noped/ }).click();
    const memberNope = voteRow(member, DOOM).getByRole("button", { name: /Noped/ });
    await expect(memberNope).toBeVisible();
    await expect(memberNope).toContainText("Noped");
    await expect(memberNope.locator("span").last()).toHaveText("1");

    await admin.goto("/vote");
    await expect(
      voteRow(admin, DOOM).locator('[role="progressbar"]'),
    ).toHaveAttribute("aria-valuenow", "3");
    await voteRow(admin, DOOM).getByRole("button", { name: /Nope|Noped/ }).click();
    const adminNope = voteRow(admin, DOOM).getByRole("button", { name: /Noped/ });
    await expect(adminNope).toBeVisible();
    await expect(adminNope.locator("span").last()).toHaveText("2");
    await expect(voteRow(admin, DOOM)).toContainText("Blocked");
  });

  test("member swipes the deck and votes apply immediately", async () => {
    await member.goto("/swipe");
    await expect(member.getByText(/1 \/ 3/)).toBeVisible();

    // Deck order is score desc: DOOM, AURORA, PIXEL. Passing now withdraws
    // the member's existing like votes on DOOM/AURORA (restored below), and
    // liking PIXEL casts a new like — both visible on the vote page at once.
    for (let i = 0; i < 3; i += 1) {
      const currentTitle = (await member.locator("h2").first().textContent()) ?? "";
      const like = currentTitle.includes(PIXEL);
      if (like) {
        await member
          .getByRole("button", { name: "Like this game" })
          .click();
      } else {
        const box = await member.locator("h2").first().boundingBox();
        expect(box).not.toBeNull();
        await member.mouse.move(
          (box?.x ?? 0) + (box?.width ?? 0) / 2,
          (box?.y ?? 0) + (box?.height ?? 0) / 2,
        );
        await member.mouse.down();
        await member.mouse.move((box?.x ?? 0) - 180, (box?.y ?? 0) + 8, { steps: 8 });
        await member.mouse.up();
      }
      if (i < 2) {
        await expect(member.getByText(`${i + 2} / 3`)).toBeVisible();
      }
    }

    // End of deck: a summary replaces the old review screen.
    await expect(member.getByRole("heading", { name: "Session done" })).toBeVisible();
    await expect(
      member.getByText(/1 liked · 0 loved · 0 noped · 2 passed/),
    ).toBeVisible();

    // The like already cast a like vote — the vote page shows it immediately.
    await member.goto("/vote");
    const pixelRow = voteRow(member, PIXEL);
    await expect(
      pixelRow.getByRole("button", { name: "Like", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");

    // Restore the pre-swipe ballot so the downstream frozen-standings
    // assertions hold: un-press the new PIXEL like, re-cast the likes that
    // passing withdrew.
    await pixelRow.getByRole("button", { name: "Like", exact: true }).click();
    await expect(
      pixelRow.getByRole("button", { name: "Like", exact: true }),
    ).toHaveAttribute("aria-pressed", "false");
    for (const title of [DOOM, AURORA]) {
      const row = voteRow(member, title);
      await expect(
        row.getByRole("button", { name: "Like", exact: true }),
      ).toHaveAttribute("aria-pressed", "false");
      await row.getByRole("button", { name: "Like", exact: true }).click();
      await expect(
        row.getByRole("button", { name: "Like", exact: true }),
      ).toHaveAttribute("aria-pressed", "true");
    }
  });

  test("admin forces the pick; member waits; admin confirms the top eligible game", async () => {
    await admin.goto("/");
    await expect(admin.getByRole("link", { name: "+ Add game" })).toBeVisible();
    admin.once("dialog", (dialog) => dialog.accept());
    await admin.getByRole("button", { name: "Pick now" }).click();
    await expect(
      admin.getByText("Vote closed — waiting for the admin to confirm the next game."),
    ).toBeVisible();

    const standings = admin.locator("section").filter({ hasText: "Frozen standings" });
    await expect(standings).toContainText(DOOM);
    await expect(standings).toContainText(AURORA);
    await expect(standings).toContainText("1♥ · 1 like");
    await expect(
      admin.locator("li").filter({ hasText: DOOM }).filter({ hasText: "Blocked" }),
    ).toBeVisible();

    const doomRow = admin.locator("label").filter({ hasText: DOOM });
    const auroraRow = admin.locator("label").filter({ hasText: AURORA });
    await expect(doomRow.locator('input[type="radio"]')).not.toBeChecked();
    await expect(auroraRow.locator('input[type="radio"]')).toBeChecked();
    await expect(auroraRow).toContainText("Top eligible");
    await expect(doomRow).toContainText("Blocked");

    await member.goto("/");
    await expect(member.getByText("The admin will confirm the next game.")).toBeVisible();
    await expect(member.getByRole("radio")).toHaveCount(0);
    await expect(
      member.getByText("Vote closed — waiting for the admin to confirm the next game."),
    ).toBeVisible();
    await expect(
      member.getByRole("button", { name: "Accept Quest" }),
    ).toHaveCount(0);

    await admin.getByRole("button", { name: "Accept Quest" }).click();
    await admin.waitForURL("/");
    // The confirmed pick starts playing immediately: the dashboard shows the
    // playing card with the finish action instead of a start button.
    await expect(admin.getByText("Current game")).toBeVisible();
    await expect(admin.locator("article").filter({ hasText: AURORA })).toBeVisible();
    await expect(
      admin.getByRole("button", { name: "Start playing" }),
    ).toHaveCount(0);
    await expect(
      admin.getByRole("button", { name: "Finish game" }),
    ).toBeVisible();
    await expect(admin.getByRole("button", { name: "Pick now" })).toHaveCount(0);
    await member.goto("/");
    await expect(member.getByRole("button", { name: "Finish game" })).toHaveCount(0);
  });

  test("finish the playing game, finished stats and the new pick screen", async () => {
    await admin.goto("/");
    await expect(admin.getByText("Current game")).toBeVisible();
    await expect(
      admin.getByRole("button", { name: "Start playing" }),
    ).toHaveCount(0);

    await admin.getByRole("button", { name: "Finish game" }).click();
    // Finishing keeps the round open — the dashboard shows the open-vote
    // state. The closed round's votes were deleted at the pick confirm, so
    // loves are fresh and the prominent CTA uses the haven't-voted variant.
    await expect(
      admin.getByRole("heading", { name: "You haven't used your loves yet — pick your 2 favorites" }),
    ).toBeVisible();
    await expect(
      admin.getByText(
        "No game is on right now. Your loves decide what the group plays next. 2 of 2 loves left — likes are unlimited.",
      ),
    ).toBeVisible();
    // The dashboard header also carries a "Vote" link, so scope these to the
    // prominent between-games CTA panel.
    const voteCta = admin.locator("section", {
      hasText: "You haven't used your loves yet",
    });
    await expect(voteCta.getByRole("link", { name: "Vote" })).toBeVisible();
    await expect(voteCta.getByRole("link", { name: "Tinder Mode" })).toBeVisible();
    // No pick is pending yet — only the admin's forced close freezes the round.
    await expect(
      admin.getByText("Vote closed — waiting for the admin to confirm the next game."),
    ).toHaveCount(0);
    await expect(
      admin.getByRole("button", { name: "Accept Quest" }),
    ).toHaveCount(0);

    // Voting stays open for members too.
    await member.goto("/");
    await expect(
      member
        .locator("section", { hasText: "You haven't used your loves yet" })
        .getByRole("link", { name: "Vote" }),
    ).toBeVisible();

    await admin.goto("/finished");
    const stats = admin.locator('[aria-label="Finished stats"]');
    await expect(stats).toBeVisible();
    await expect(stats).toContainText("Games finished");
    await expect(stats).toContainText("Total playing days");
    const finishedRow = admin.locator("li").filter({ hasText: AURORA });
    await expect(finishedRow).toBeVisible();
    await expect(finishedRow).toContainText(/Played \d{4}-\d{2}-\d{2} → \d{4}-\d{2}-\d{2}/);

    // The admin freezes the still-open round into a pending pick.
    await admin.goto("/");
    admin.once("dialog", (dialog) => dialog.accept());
    await admin.getByRole("button", { name: "Pick now" }).click();
    await expect(
      admin.getByText("Vote closed — waiting for the admin to confirm the next game."),
    ).toBeVisible();
    await expect(
      admin.getByRole("button", { name: "Accept Quest" }),
    ).toBeVisible();
    await expect(
      admin.getByRole("heading", { name: "Frozen standings" }),
    ).toBeVisible();
    await expect(
      admin.getByRole("heading", { name: "Confirm the next game" }),
    ).toBeVisible();

    // Doom carries one heat point (floor(3 / 2) from its love + like round) but
    // stays blocked by the group's two nopes, so Pixel is the pre-selected
    // top eligible game.
    const doomRow = admin.locator("label").filter({ hasText: DOOM });
    const pixelRow = admin.locator("label").filter({ hasText: PIXEL });
    await expect(doomRow).toContainText("+1 past");
    await expect(doomRow).toContainText("Blocked");
    await expect(doomRow.locator('input[type="radio"]')).not.toBeChecked();
    await expect(pixelRow.locator('input[type="radio"]')).toBeChecked();
    await expect(pixelRow).toContainText("Top eligible");

    await member.goto("/");
    await expect(
      member.getByText("Vote closed — waiting for the admin to confirm the next game."),
    ).toBeVisible();
    await expect(member.getByText("The admin will confirm the next game.")).toBeVisible();

    await admin.getByRole("button", { name: "Accept Quest" }).click();
    await admin.waitForURL("/");
    // The confirmed pick starts playing immediately: the dashboard shows the
    // playing card with the finish action instead of a start button.
    await expect(admin.getByText("Current game")).toBeVisible();
    await expect(admin.locator("article").filter({ hasText: PIXEL })).toBeVisible();
    await expect(
      admin.getByRole("button", { name: "Start playing" }),
    ).toHaveCount(0);
    await expect(
      admin.getByRole("button", { name: "Finish game" }),
    ).toBeVisible();
  });

  test("logout revokes old cookies and a reserved re-invite restores the member", async ({
    browser,
  }) => {
    const oldCookie = (await memberContext.cookies()).find(
      (cookie) => cookie.name === "gb_session",
    );
    expect(oldCookie).toBeDefined();

    await member.goto("/settings");
    await member.getByRole("button", { name: "Log out" }).click();
    await member.waitForURL(/\/join$/);

    const staleContext = await browser.newContext();
    await staleContext.addCookies([
      {
        name: "gb_session",
        value: oldCookie!.value,
        url: state.baseUrl,
        httpOnly: true,
        secure: false,
        sameSite: "Lax",
      },
    ]);
    const stalePage = await staleContext.newPage();
    await stalePage.goto("/");
    await stalePage.waitForURL(/\/join$/);
    await staleContext.close();

    await admin.goto("/settings");
    await admin.locator("#re-invite-member").selectOption({ label: "Sam" });
    await admin.getByRole("button", { name: "Create re-invite link" }).click();
    await expect(admin.getByText("New invite link")).toBeVisible();
    const createdUrl = await admin
      .locator("code")
      .filter({ hasText: "/join/" })
      .first()
      .textContent();
    expect(createdUrl).toContain("/join/");

    await member.goto(createdUrl!);
    await expect(member.locator('input[name="name"]')).toHaveValue("Sam");
    await expect(member.locator('input[name="name"]')).toHaveAttribute("readonly", "");
    await member.getByRole("button", { name: "Sign back in" }).click();
    await member.waitForURL("/");
    await member.goto("/settings");
    await expect(member.getByText("Signed in as Sam")).toBeVisible();
    const newCookie = (await memberContext.cookies()).find(
      (cookie) => cookie.name === "gb_session",
    );
    expect(newCookie?.value).not.toBe(oldCookie!.value);
  });

  test("surfaces invite errors and returns 429 with Retry-After at the limit", async ({
    browser,
  }) => {
    await admin.goto("/settings");
    await admin.getByRole("button", { name: "Create invite link" }).click();
    await expect(admin.getByText(/Share it with someone new/)).toBeVisible();
    const createdUrl = await admin
      .locator("code")
      .filter({ hasText: "/join/" })
      .first()
      .textContent();
    expect(createdUrl).toContain("/join/");

    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(createdUrl!);
    await page.fill('input[name="name"]', "Alex");

    async function submitDuplicate() {
      const responsePromise = page.waitForResponse(
        (response) =>
          response.url().includes("/_serverFn/") && response.request().method() === "POST",
      );
      await page.getByRole("button", { name: "Join", exact: true }).click();
      return responsePromise;
    }

    let limited = false;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const response = await submitDuplicate();
      if (response.status() === 429) {
        expect(response.headers()["retry-after"]).toMatch(/^[1-9]\d*$/);
        limited = true;
        break;
      }
      expect(response.status()).toBe(200);
      await expect(page.getByRole("alert")).toContainText("already in the group");
    }
    expect(limited).toBe(true);
    await expect(page.getByRole("alert")).toContainText("Too many attempts. Try again in");
    await context.close();
  });

  test("a finished game's GG! stamp never fires on the next picked game (no reloads between)", async () => {
    // Pixel is playing at this point in the suite. Run the whole
    // finish → pick-next cycle client-side — no page reloads — so the
    // dashboard's component state persists across the cycle.
    await admin.goto("/");
    await expect(admin.getByText("Current game")).toBeVisible();

    await admin.getByRole("button", { name: "Finish game" }).click();
    await expect(admin.getByRole("button", { name: "Pick now" })).toBeVisible();

    admin.once("dialog", (dialog) => dialog.accept());
    await admin.getByRole("button", { name: "Pick now" }).click();
    await expect(admin.getByRole("button", { name: "Accept Quest" })).toBeVisible();

    // Doom is blocked, so nothing may be pre-selected; pick any backlog game.
    const checked = admin.locator('input[name="next-game"]:checked');
    if ((await checked.count()) === 0) {
      await admin.locator('input[name="next-game"]').first().check();
    }
    await admin.getByRole("button", { name: "Accept Quest" }).click();
    await expect(admin.getByText("Current game")).toBeVisible();

    // Regression: the finished game's celebration must not fire on the game
    // that was just started.
    await expect(admin.getByText("GG!", { exact: true })).toHaveCount(0);
  });

  test("logo tab navigates to dashboard from any page", async () => {
    await admin.goto("/settings");
    await admin.locator('nav a[aria-label="Home"]').click();
    await admin.waitForURL("/");
    // The dashboard title is the MondayQuest wordmark (logo as the Q); its
    // accessible name must be the full word, not "Monday uest".
    await expect(admin.getByRole("heading", { name: "MondayQuest" })).toBeVisible();
  });

  test("active tab shows equipped glow on each route", async () => {
    await admin.goto("/");
    await expect(admin.locator('nav a[aria-label="Home"]')).toHaveClass(/bg-violet-500\/10/);
    await expect(admin.locator('nav a[aria-label="Vote"]')).not.toHaveClass(/bg-violet-500\/10/);

    await admin.goto("/vote");
    await expect(admin.locator('nav a[aria-label="Vote"]')).toHaveClass(/bg-violet-500\/10/);
    await expect(admin.locator('nav a[aria-label="Home"]')).not.toHaveClass(/bg-violet-500\/10/);

    await admin.goto("/backlog");
    await expect(admin.locator('nav a[aria-label="Pile of Shame"]')).toHaveClass(/bg-violet-500\/10/);

    await admin.goto("/settings");
    await expect(admin.locator('nav a[aria-label="Settings"]')).toHaveClass(/bg-violet-500\/10/);
  });

  test("tab bar labels hidden in landscape, icons still visible", async () => {
    try {
      await admin.setViewportSize({ width: 844, height: 390 });
      await admin.goto("/");
      // The label span (first span child) should be hidden in landscape
      await expect(admin.locator('nav a[aria-label="Vote"] span').first()).toBeHidden();
      await expect(admin.locator('nav a[aria-label="Vote"] svg')).toBeVisible();
    } finally {
      await admin.setViewportSize({ width: 390, height: 844 });
    }
  });

  test("content bottom padding clears the fixed tab bar", async () => {
    await admin.goto("/backlog");
    await admin.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const hallOfFame = admin.getByRole("link", { name: "Hall of Fame" });
    await expect(hallOfFame).toBeVisible();
    const box = await hallOfFame.boundingBox();
    const navBox = await admin.locator("nav").boundingBox();
    expect(box).not.toBeNull();
    expect(navBox).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThan(navBox!.y);
  });
});
