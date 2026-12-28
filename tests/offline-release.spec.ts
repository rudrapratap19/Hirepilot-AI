import { test, expect, chromium } from "@playwright/test";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { open, hash } from "../apps/server/dist/db.js";
import { createApp } from "../apps/server/dist/app.js";

test("offline release workflow without Google or AI providers", async ({}, info) => {
  const path = resolve("apps/extension/dist");
  const origin = "chrome-extension://hbgenlnbkgenfphhnoolfgjnkbnmibjo";
  const token = randomBytes(32).toString("hex");
  const file = info.outputPath("offline.sqlite");
  let db = open(file);
  const start = () =>
    createApp(db, origin, () => hash(token), false, { allowCloud: false }).listen(
      4317,
      "127.0.0.1",
    );
  let server = start();
  const browser = await chromium.launchPersistentContext("", {
    headless: true,
    channel: "chromium",
    acceptDownloads: true,
    args: ["--disable-extensions-except=" + path, "--load-extension=" + path],
  });
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(6000);
    p.on("dialog", (d) => d.accept());
    const click = (name: string) =>
      p.getByRole("button", { name, exact: true }).click();
    const field = (name: string) => p.locator('[name="' + name + '"]');

    await p.goto(origin + "/dashboard.html");
    await p.fill("#token", token);
    await click("Pair");
    await expect(p.getByText("Connected · Personal")).toBeVisible();

    await click("Create your profile");
    await field("displayName").fill("Offline Candidate");
    await click("Save profile");
    await field("claimText").fill("Built local SQLite tools");
    await field("evidenceRef").fill("Repo notes");
    await field("tags").fill("sqlite, typescript");
    await field("kind").selectOption("project");
    await field("verified").check();
    await click("Add claim");
    await expect(p.getByText("Verified · Built local SQLite tools")).toBeVisible();

    await click("Campaigns");
    await click("Save campaign");
    await expect(p.getByRole("button", { name: "Edit Mobile" })).toBeVisible();
    await click("Companies");
    await click("+ Add company");
    await field("name").fill("=Formula Co");
    await click("Save company");
    await expect(p.locator("#notice")).toHaveText("Saved company");

    await p.goto(origin + "/dashboard.html?view=Jobs&action=new");
    await field("company_id").selectOption({ label: "=Formula Co" });
    await field("title").fill("Offline Mobile Role");
    await field("source_url").fill("https://example.org/jobs/offline-1");
    await field("employment_type").selectOption("fulltime");
    await p.getByText("Matching requirements").click();
    await field("req_required").fill("SQLite");
    await field("req_domains").fill("Mobile");
    for (const key of ["seniority", "authorization", "location"])
      await field("req_" + key).selectOption("met");
    await field("req_reviewed").check();
    await click("Save job");
    await field("status").selectOption("open");
    await click("Save job");
    await expect(field("status")).toHaveValue("open");
    await click("Match");
    await expect(p.locator(".match")).toBeVisible();
    await click("Track application");
    await click("Mark shortlisted");
    await click("Mark applied");
    await expect(p.getByText("Application · applied")).toBeVisible();

    await click("Settings");
    await expect(p.getByText(/Google is disconnected/)).toBeVisible();
    const dlPromise = p.waitForEvent("download");
    await click("Export Applications CSV");
    const dl = await dlPromise;
    const csvText = readFileSync(await dl.path(), "utf8");
    expect(csvText).toContain("'=Formula Co");
    expect(csvText).toContain("applied");

    // Restart server and verify state survives offline
    await new Promise<void>((done) => server.close(() => done()));
    db.close();
    db = open(file);
    server = start();
    await p.reload();
    await expect(p.getByText("Connected · Personal")).toBeVisible();
    expect(db.prepare("SELECT status FROM applications").get()).toEqual({
      status: "applied",
    });
  } finally {
    await browser.close();
    await new Promise<void>((done) => server.close(() => done()));
    db.close();
  }
});
