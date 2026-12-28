import { test, expect, chromium } from "@playwright/test";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { open, hash, seed } from "../apps/server/dist/db.js";
import { createApp } from "../apps/server/dist/app.js";
test("pair, capture, import, track and restart", async ({}, info) => {
  const path = resolve("apps/extension/dist");
  const origin = "chrome-extension://hbgenlnbkgenfphhnoolfgjnkbnmibjo";
  const token = randomBytes(32).toString("hex");
  const file = info.outputPath("test.sqlite");
  let db = open(file);
  seed(db);
  const start = () =>
    createApp(db, origin, () => hash(token), true).listen(4317, "127.0.0.1");
  let server = start();
  const browser = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    args: ["--disable-extensions-except=" + path, "--load-extension=" + path],
  });
  try {
    const p = await browser.newPage();
    p.on("pageerror", (e) => console.error(e.message));
    p.on("response", (r) => {
      if (!r.ok()) console.log(r.url(), r.status());
    });
    await p.goto(origin + "/popup.html");
    await expect(p.locator("#state")).toHaveText("Pair in Settings");
    await p.goto(origin + "/dashboard.html");
    await p.fill("#token", token);
    const click = (name: string) =>
      p.getByRole("button", { name, exact: true }).click({ timeout: 4000 });
    const fill = (name: string, value: string) =>
      p.locator('[name="' + name + '"]').fill(value, { timeout: 4000 });
    await click("Pair");
    await expect(p.locator("#state")).toHaveText("Connected · Demo");
    await click("Companies");
    await click("+ Add company");
    await fill("name", "Example Labs");
    await fill("domain", "example.org");
    await click("Save company");
    await expect(p.locator("#notice")).toHaveText("Saved company");
    await click("Jobs");
    await click("+ Add job");
    await p.selectOption("[name=company_id]", { label: "Example Labs" });
    await fill("title", "Flutter internship");
    await fill(
      "source_url",
      "https://careers.example.org/jobs?id=41&utm_source=test",
    );
    await fill("pay_min_minor", "25000");
    await p.selectOption("[name=employment_type]", "intern");
    await p.selectOption("[name=pay_period]", "month");
    await click("Save job");
    await expect(p.locator("#notice")).toHaveText("Saved job");
    await click("Track application");
    p.on("dialog", (d) => d.accept());
    await click("Mark shortlisted");
    await click("Mark applied");
    await expect(p.getByText("Application · applied")).toBeVisible();
    await click("Import");
    await p.locator("input[type=file]").setInputFiles({
      name: "test.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "name,company_domain,email\nAsha Demo,example.org,asha@example.org\nAsha Demo,example.org,asha@EXAMPLE.ORG\nRavi,example.org,bad\nNeha,example.org,neha@example.org",
      ),
    });
    await click("Preview CSV");
    await expect(p.locator("input:checked")).toHaveCount(2);
    await click("Import selected");
    await expect(p.locator("#notice")).toContainText("2 contacts imported");
    await p.fill("#search", "Asha");
    await p.locator(".record").first().click();
    await fill("role", "Recruiter");
    await click("Save contact");
    await expect(p.locator("#notice")).toHaveText("Saved contact");
    await new Promise<void>((done) => server.close(() => done()));
    db.close();
    await p.goto(origin + "/popup.html");
    await expect(p.locator("#state")).toHaveText("Local server offline");
    db = open(file);
    server = start();
    await p.goto(origin + "/dashboard.html");
    await click("Jobs");
    await p.fill("#search", "Flutter");
    await p.locator(".record").first().click();
    await expect(p.getByText("Application · applied")).toBeVisible();
    await expect(p.locator("[name=pay_min_minor]")).toHaveValue("25000.00");
    expect(
      db.prepare("SELECT role FROM contacts WHERE name='Asha Demo'").get(),
    ).toEqual({ role: "Recruiter" });
  } finally {
    await browser.close();
    server.close();
    db.close();
  }
});
