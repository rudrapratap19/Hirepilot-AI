import { test, expect, chromium } from "@playwright/test";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { open, seed, hash, now } from "../apps/server/dist/db.js";
import { saveProfile } from "../apps/server/dist/profile.js";
import { createApp } from "../apps/server/dist/app.js";
import { configure } from "../apps/server/dist/ai/service.js";
const origin = "chrome-extension://hbgenlnbkgenfphhnoolfgjnkbnmibjo";
for (const mock of [false, true])
  test(
    mock
      ? "suggestion creates an unapproved revision"
      : "offline approval, clipboard, confirmed send, snooze and reply",
    async ({}, info) => {
      const db = open(info.outputPath("outreach.sqlite"));
      seed(db);
      saveProfile(db, {
        expectedVersion: 0,
        profile: { displayName: "Sample Candidate" },
      });
      db.prepare("UPDATE contacts SET email_verified_at=?").run(now());
      if (mock)
        configure(db, {
          provider: "ollama",
          model: "mock",
          cloud: false,
          limit: 0,
        });
      const token = randomBytes(32).toString("hex");
      const path = resolve("apps/extension/dist");
      const app = createApp(db, origin, () => hash(token), true, {
        generate: async () => ({
          subject: "Networking",
          body: "Hello, could you share how you got started?",
          claimIds: [],
          sourceFactIds: [],
          warnings: [],
        }),
      });
      const server = app.listen(4317, "127.0.0.1");
      const browser = await chromium.launchPersistentContext("", {
        channel: "chromium",
        headless: true,
        args: [
          "--disable-extensions-except=" + path,
          "--load-extension=" + path,
        ],
      });
      try {
        const p = await browser.newPage();
        p.setDefaultTimeout(4500);
        p.on("dialog", (d) => d.accept());
        p.on("pageerror", (e) => console.log(e.message));
        const click = (name: string) =>
          p.getByRole("button", { name, exact: true }).click();
        await p.goto(origin + "/dashboard.html");
        await p.fill("#token", token);
        await click("Pair");
        await expect(p.getByText("Connected · Demo")).toBeVisible();
        await click("Outreach");
        await p.selectOption("[name=channel]", "email");
        await click("Review contact history");
        await click("Reviewed · open conversation");
        await click("Create application draft");
        if (mock) {
          await click("Suggest draft");
          await click("Apply suggestion");
          await expect(
            p.getByText("Revision 2 · editable · ollama"),
          ).toBeVisible();
          await expect(p.getByLabel("Message", { exact: true })).toHaveValue(
            "Hello, could you share how you got started?",
          );
          await expect(p.getByText("Copy approved message")).toHaveCount(0);
          return;
        }
        await click("Approve exact revision");
        await click("Copy approved message");
        await expect(
          p.getByText("Copied. Send status unchanged."),
        ).toBeVisible();
        expect(
          db
            .prepare(
              "SELECT count(*) n FROM events WHERE event_type='message_sent'",
            )
            .get(),
        ).toEqual({ n: 0 });
        await click("Confirm manually sent");
        await expect(p.locator("#editor h2").first()).toContainText("messaged");
        await click("Today");
        await click("Snooze");
        await expect
          .poll(() =>
            db
              .prepare("SELECT version FROM tasks WHERE status='pending'")
              .get(),
          )
          .toEqual({ version: 2 });
        await click("Review conversation");
        await click("Confirm reply received");
        await expect(p.locator("#editor h2").first()).toContainText("replied");
        expect(
          db
            .prepare("SELECT count(*) n FROM tasks WHERE status='pending'")
            .get(),
        ).toEqual({ n: 0 });
      } finally {
        await browser.close();
        server.close();
        db.close();
      }
    },
  );
