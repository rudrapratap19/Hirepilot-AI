import { test, expect, chromium } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { open, seed, hash, now, type Row } from "../apps/server/dist/db.js";
import { worker } from "../apps/server/dist/queue.js";
import { createApp } from "../apps/server/dist/app.js";
import { saveProfile } from "../apps/server/dist/profile.js";
import { tabs, snapshot } from "../apps/server/dist/exports/projection.js";
import type { GoogleAccess } from "../apps/server/dist/google/oauth.js";
const origin = "chrome-extension://hbgenlnbkgenfphhnoolfgjnkbnmibjo";
test("isolated Gmail draft, Sheets, disconnect, offline CSV and scoped deletion", async ({}, info) => {
  const db = open(info.outputPath("tracker.sqlite"));
  seed(db);
  saveProfile(db, {
    expectedVersion: 0,
    profile: { displayName: "Sample Candidate" },
  });
  db.prepare("UPDATE contacts SET email_verified_at=?").run(now());
  const token = randomBytes(32).toString("hex");
  let connected = true,
    creates = 0;
  const fake: GoogleAccess = {
    status: () => ({
      enabled: ["gmail", "sheets"],
      connected: connected ? ["gmail", "sheets"] : [],
      account: connected ? "demo" : null,
      label: connected ? "t***@example.org" : null,
      reauth: false,
    }),
    connect: async () => ({}),
    attempt: () => ({}),
    disconnect: async () => {
      connected = false;
      return true;
    },
    request: async (feature, account, path, body, guard) => {
      guard?.();
      if (feature === "gmail") {
        expect(path).toBe("drafts");
        creates++;
        return { id: "demo-id", message: { id: "message-id" } };
      }
      if (!path) return { spreadsheetId: "book" };
      if (path.includes("?fields"))
        return {
          spreadsheetId: "book",
          sheets: tabs.map((title, i) => ({
            properties: { title, sheetId: i + 1 },
          })),
        };
      if (path.includes("batchGet"))
        return {
          valueRanges: tabs.map((tab) => ({ values: [snapshot(db)[tab][0]] })),
        };
      expect((body as Row).valueInputOption).toBe("RAW");
      return {};
    },
  };
  const app = createApp(db, origin, () => hash(token), true, { google: fake });
  const server = app.listen(4317, "127.0.0.1");
  const w = worker(db, app.locals.handlers),
    timer = setInterval(() => void w.tick(), 100);
  const path = resolve("apps/extension/dist");
  const browser = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: true,
    acceptDownloads: true,
    args: ["--disable-extensions-except=" + path, "--load-extension=" + path],
  });
  try {
    const p = await browser.newPage();
    p.setDefaultTimeout(6000);
    p.on("dialog", (d) => d.accept());
    const click = (name: string) =>
      p.getByRole("button", { name, exact: true }).click();
    const shot = async (name: string) => {
      await p.screenshot({
        path: info.outputPath(name + ".png"),
        fullPage: true,
      });
    };
    await p.goto(origin + "/dashboard.html");
    await p.fill("#token", token);
    await click("Pair");
    await expect(p.getByText("Top opportunities")).toBeVisible();
    await shot("today");
    await click("Outreach");
    await p.selectOption("[name=channel]", "email");
    await click("Review contact history");
    await click("Reviewed · open conversation");
    await click("Create application draft");
    await click("Approve exact revision");
    await expect(p.getByText("Create Gmail draft")).toBeVisible();
    await shot("approved");
    await click("Create Gmail draft");
    await expect(p.getByText("Review in Gmail Drafts")).toBeVisible();
    expect(creates).toBe(1);
    expect(db.prepare("SELECT count(*) n FROM tasks").get()).toEqual({ n: 0 });
    await click("Confirm sent in Gmail");
    await expect(p.locator("#editor h2").first()).toContainText("messaged");
    await click("Settings");
    await click("Create private workbook");
    await click("Sync now");
    await expect(p.getByText(/Last sync/)).toBeVisible();
    await shot("integrations");
    await click("Disconnect Google");
    await expect(p.getByText(/Google is disconnected/)).toBeVisible();
    const download = p.waitForEvent("download");
    await click("Export Outreach CSV");
    const file = await download;
    expect(readFileSync(await file.path(), "utf8")).toContain("messaged");
    await click("Contacts");
    await click("Preview deletion · contact");
    await expect(p.getByText("Top opportunities")).toBeVisible();
    expect(db.prepare("SELECT count(*) n FROM contacts").get()).toEqual({
      n: 19,
    });
  } finally {
    clearInterval(timer);
    await browser.close();
    server.close();
    db.close();
  }
});
