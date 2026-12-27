import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import sharp from "sharp";

interface E2eState {
  baseUrl: string;
  setupToken: string;
  setupUrl: string;
  dataDir: string;
  pid: number;
}

const state = JSON.parse(
  readFileSync(join(tmpdir(), "games-backlog-e2e-state.json"), "utf-8"),
) as E2eState;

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
  await expect(page.getByText(`Signed in as ${name}`)).toBeVisible();
}

async function createGame(page: Page, title: string, pitch: string): Promise<string> {
  await page.goto("/games/new");
  await page.fill('input[name="title"]', title);
  await page.fill('input[name="platform"]', "PC");
  await page.fill('input[name="minPlayers"]', "1");
  await page.fill('input[name="maxPlayers"]', "4");
  await page.fill('textarea[name="pitch"]', pitch);
  await page.fill('input[name="trailer"]', "https://youtu.be/dQw4w9WgXcQ");
  await page.getByRole("button", { name: "Add to backlog" }).click();
  await page.waitForURL(/\/games\/[^/]+$/);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  return page.url().split("/").pop() as string;
}

function backlogCard(page: Page, title: string) {
  return page.locator("article").filter({ hasText: title });
}

test.describe.serial("games-backlog smoke", () => {
  test("first admin joins via the boot setup invite link", async ({ browser }) => {
    adminContext = await browser.newContext();
    admin = await adminContext.newPage();
    await joinViaToken(admin, state.setupToken, "Alex");
    await expect(admin.locator("nav a")).toHaveText(["Vote", "List", "Settings"]);
    const sessionCookie = (await adminContext.cookies()).find(
      (cookie) => cookie.name === "gb_session",
    );
    expect(sessionCookie).toBeDefined();
    expect(sessionCookie?.httpOnly).toBe(true);
    expect(sessionCookie?.secure).toBe(false);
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

  test("both members add games with trailers and upload a screenshot", async () => {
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
    await expect(admin.getByRole("button", { name: "Play trailer" })).toBeVisible();
    const pixelId = await createGame(
      member,
      PIXEL,
      "Farming sim where every crop is a tiny roguelike.",
    );
    expect(pixelId).toBeTruthy();

    await admin.goto(`/games/${auroraId}/edit`);
    await expect(admin.locator('input[name="title"]')).toHaveValue(AURORA);
    await expect(admin.locator('input[name="trailer"]')).toHaveValue("dQw4w9WgXcQ");

    await admin.fill('input[name="maxPlayers"]', "0");
    await admin.getByRole("button", { name: "Save changes" }).click();
    await expect(admin.getByText("Maximum players must be at least 1.")).toBeVisible();
    await admin.fill('input[name="maxPlayers"]', "4");

    const png = await sharp({
      create: { width: 96, height: 54, channels: 3, background: "#8b5cf6" },
    })
      .png()
      .toBuffer();
    await admin.setInputFiles('input[aria-label="Choose screenshots to upload"]', {
      name: "screenshot.png",
      mimeType: "image/png",
      buffer: png,
    });
    await expect(admin.getByText("1 screenshot added.")).toBeVisible();
    await expect(admin.locator('img[alt="Game screenshot"]')).toBeVisible();

    await admin.getByRole("button", { name: "Save changes" }).click();
    await admin.waitForURL(new RegExp(`/games/${auroraId}$`));
    await expect(admin.getByRole("heading", { name: "Screenshots" })).toBeVisible();

    await admin.goto("/backlog");
    const auroraCard = backlogCard(admin, AURORA);
    await expect(auroraCard.locator("img").first()).toBeVisible();
  });

  test("both cast points on the list and vote pages; two nopes block the top game", async () => {
    await admin.goto("/backlog");
    const nav = admin.locator("nav a");
    await expect(nav.filter({ hasText: "List" })).toHaveClass(/bg-violet-500\/15/);
    await expect(nav.filter({ hasText: "Vote" })).not.toHaveClass(/bg-violet-500\/15/);

    await backlogCard(admin, DOOM).getByRole("button", { name: "Cast 3" }).click();
    await expect(
      backlogCard(admin, DOOM).getByLabel("My points on this game"),
    ).toHaveText("3");
    await backlogCard(admin, AURORA).getByRole("button", { name: "Cast one point" }).click();
    await expect(
      backlogCard(admin, AURORA).getByLabel("My points on this game"),
    ).toHaveText("1");

    await member.goto("/");
    await backlogCard(member, DOOM).getByRole("button", { name: "Cast one point" }).click();
    await expect(
      backlogCard(member, DOOM).locator('[role="progressbar"]'),
    ).toHaveAttribute("aria-valuenow", "4");
    await backlogCard(member, AURORA).getByRole("button", { name: "Cast one point" }).click();
    await expect(
      backlogCard(member, AURORA).locator('[role="progressbar"]'),
    ).toHaveAttribute("aria-valuenow", "2");

    await backlogCard(member, DOOM).getByRole("button", { name: /Nope|Noped/ }).click();
    const memberNope = backlogCard(member, DOOM).getByRole("button", { name: /Noped/ });
    await expect(memberNope).toBeVisible();
    await expect(memberNope).toContainText("Noped");
    await expect(memberNope.locator("span").last()).toHaveText("1");

    await admin.goto("/");
    await expect(
      backlogCard(admin, DOOM).locator('[role="progressbar"]'),
    ).toHaveAttribute("aria-valuenow", "4");
    await backlogCard(admin, DOOM).getByRole("button", { name: /Nope|Noped/ }).click();
    const adminNope = backlogCard(admin, DOOM).getByRole("button", { name: /Noped/ });
    await expect(adminNope).toBeVisible();
    await expect(adminNope.locator("span").last()).toHaveText("2");
    await expect(backlogCard(admin, DOOM)).toContainText("Blocked");
  });

  test("member swipes the deck, reviews likes, casts from the review screen", async () => {
    await member.goto("/swipe");
    await expect(member.getByText(/1 \/ 3/)).toBeVisible();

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
    await expect(member.getByRole("heading", { name: "Your likes" })).toBeVisible();

    const budget = member.locator("section").filter({ hasText: "Remaining budget" });
    const memberSpentSoFar = await budget.locator("span").first().textContent();
    expect(Number(memberSpentSoFar)).toBe(8);

    const likedRow = member.locator("li").filter({ hasText: PIXEL });
    await expect(likedRow).toBeVisible();
    await likedRow.getByRole("button", { name: "Cast one point" }).click();
    await expect(budget.locator("span").first()).toHaveText("7");
    await expect(likedRow.getByLabel("My points on this game")).toHaveText("1");
  });

  test("admin forces the pick; member waits; admin confirms the top eligible game", async () => {
    await admin.goto("/");
    admin.once("dialog", (dialog) => dialog.accept());
    await admin.getByRole("button", { name: "Pick now" }).click();
    await expect(
      admin.getByText("Voting is closed — waiting for the admin to confirm the next game."),
    ).toBeVisible();

    const standings = admin.locator("section").filter({ hasText: "Frozen standings" });
    await expect(standings).toContainText(DOOM);
    await expect(standings).toContainText(AURORA);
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
      member.getByRole("button", { name: "Confirm next game" }),
    ).toHaveCount(0);

    await admin.getByRole("button", { name: "Confirm next game" }).click();
    await admin.waitForURL("/");
    await expect(admin.getByText("Up next")).toBeVisible();
    await expect(admin.locator("article").filter({ hasText: AURORA })).toBeVisible();
    await expect(
      admin.getByRole("button", { name: "Start playing" }),
    ).toBeVisible();
  });

  test("start the chosen game, finish it with stars, finished stats and new pick screen", async () => {
    await admin.getByRole("button", { name: "Start playing" }).click();
    await expect(admin.getByText("Now playing")).toBeVisible();
    await expect(admin.getByText("Up next")).toHaveCount(0);

    await admin.getByRole("button", { name: "4 stars" }).click();
    await admin.getByRole("button", { name: "Finish game" }).click();
    await expect(
      admin.getByText("Vote closed — waiting for the admin to confirm the next game."),
    ).toBeVisible();
    await expect(
      admin.getByRole("button", { name: "Confirm next game" }),
    ).toBeVisible();
    await expect(
      admin.getByRole("heading", { name: "Confirm the next game" }),
    ).toBeVisible();

    await admin.goto("/finished");
    const stats = admin.locator('[aria-label="Finished stats"]');
    await expect(stats).toBeVisible();
    await expect(stats).toContainText("Games finished");
    const finishedRow = admin.locator("li").filter({ hasText: AURORA });
    await expect(finishedRow).toBeVisible();
    await expect(finishedRow).toContainText("Your rating: 4/5");

    await admin.goto("/");
    await expect(
      admin.getByText("Voting is closed — waiting for the admin to confirm the next game."),
    ).toBeVisible();
    await expect(
      admin.getByRole("heading", { name: "Frozen standings" }),
    ).toBeVisible();
    await expect(
      admin.getByRole("heading", { name: "Confirm the next game" }),
    ).toBeVisible();

    await member.goto("/");
    await expect(
      member.getByText("Vote closed — waiting for the admin to confirm the next game."),
    ).toBeVisible();
    await expect(member.getByText("The admin will confirm the next game.")).toBeVisible();
  });
});
