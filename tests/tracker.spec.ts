import { test, expect, chromium } from "@playwright/test";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { open, hash } from "../apps/server/dist/db.js";
import { createApp } from "../apps/server/dist/app.js";
test("personal setup, scoring, campaign switching, application restart and revoked evidence", async ({}, info) => {
  const path = resolve("apps/extension/dist"),
    origin = "chrome-extension://hbgenlnbkgenfphhnoolfgjnkbnmibjo";
  const token = randomBytes(32).toString("hex");
  const file = info.outputPath("personal.sqlite");
  let db = open(file);
  const start = () =>
    createApp(db, origin, () => hash(token)).listen(4317, "127.0.0.1");
  let server = start();
  const browser = await chromium.launchPersistentContext("", {
    headless: true,
    channel: "chromium",
    args: ["--disable-extensions-except=" + path, "--load-extension=" + path],
  });
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(4500);
    p.on("pageerror", (e) => console.error(e.message));
    p.on("dialog", (d) => d.accept());
    const click = (name: string) =>
      p.getByRole("button", { name, exact: true }).click();
    const field = (name: string) => p.locator('[name="' + name + '"]');
    await p.goto(origin + "/dashboard.html");
    await p.fill("#token", token);
    await click("Pair");
    await click("Create your profile");
    await field("displayName").fill("Sample Candidate");
    await click("Save profile");
    await field("claimText").fill("Built a Flutter map");
    await field("evidenceRef").fill("Project notes");
    await field("tags").fill("flutter, mobile");
    await field("kind").selectOption("project");
    await field("verified").check();
    await click("Add claim");
    await expect(p.getByText("Verified · Built a Flutter map")).toBeVisible();
    await click("Campaigns");
    await click("Save campaign");
    await expect(p.getByRole("button", { name: "Edit Mobile" })).toBeVisible();
    await click("Set up SDE");
    await click("Save campaign");
    await expect(p.getByText("Edit SDE", { exact: true })).toBeVisible();
    await click("Today");
    await expect(
      p.getByRole("heading", { name: "Top opportunities" }),
    ).toBeVisible();
    await p.selectOption("#campaign", { label: "Mobile" });
    await click("Add your first company");
    await field("name").fill("Test Studio");
    await click("Save company");
    await expect(p.locator("#notice")).toHaveText("Saved company");
    await p.goto(origin + "/dashboard.html?view=Jobs&action=new");
    await field("company_id").selectOption({ label: "Test Studio" });
    await field("title").fill("Mobile Intern");
    await field("source_url").fill("https://example.org/job?id=1");
    await field("employment_type").selectOption("intern");
    await p.getByText("Matching requirements").click();
    await field("req_required").fill("Flutter");
    await field("req_domains").fill("Mobile");
    for (const key of ["seniority", "authorization", "location"])
      await field("req_" + key).selectOption("met");
    await field("req_reviewed").check();
    await click("Save job");
    await field("status").selectOption("open");
    await click("Save job");
    await expect(field("status")).toHaveValue("open");
    await click("Match");
    await expect(p.locator(".match")).toContainText("95/100");
    await p.getByText("Score breakdown and supporting evidence").click();
    await expect(p.locator(".match")).toContainText("Project notes");
    await click("Today");
    await expect(
      p.getByRole("heading", { name: "Top opportunities" }),
    ).toBeVisible();
    await expect(p.locator(".record")).toContainText("95/100");
    await p.selectOption("#campaign", { label: "SDE" });
    await expect(p.locator(".record")).toContainText("Run match");
    await p.selectOption("#campaign", { label: "Mobile" });
    await expect(p.locator(".record")).toContainText("95/100");
    await p.locator(".record").click();
    await click("Track application");
    await click("Mark shortlisted");
    await click("Mark applied");
    await expect(p.getByText("Application · applied")).toBeVisible();
    await new Promise<void>((done) => server.close(() => done()));
    db.close();
    db = open(file);
    server = start();
    await p.reload();
    await expect(p.getByText("No pending job reviews.")).toBeVisible();
    await click("Jobs");
    await expect(p.getByText("Application · applied")).toBeVisible();
    await click("Profile");
    await p.getByText("Verified · Built a Flutter map").click();
    await field("verified").first().uncheck();
    await click("Update claim");
    await expect(
      p.getByText("Needs review · Built a Flutter map"),
    ).toBeVisible();
    await click("Jobs");
    await expect(p.locator(".match")).toContainText("Out of date");
    await click("Recalculate");
    await expect(p.locator(".match")).toContainText("45/100");
    await p.setViewportSize({ width: 375, height: 820 });
    await expect(p.locator(".match")).toBeVisible();
    expect(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  } finally {
    await browser.close();
    server.close();
    db.close();
  }
});
