import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import { parse } from "csv-parse/sync";
import request from "supertest";
import { createApp } from "../src/app.js";
import {
  open,
  seed,
  one,
  now,
  hash,
  type Row,
  type DB,
  Problem,
} from "../src/db.js";
import { worker } from "../src/queue.js";
import { saveProfile } from "../src/profile.js";
import { generate, action } from "../src/outreach/drafts.js";
import { loopback, oauth, type GoogleAccess } from "../src/google/oauth.js";
import { plan } from "../src/google/sheets.js";
import { tabs, snapshot } from "../src/exports/projection.js";
import { createThread } from "../src/outreach/policy.js";
import { write } from "../src/records.js";
import { privacy } from "../src/exports/privacy.js";
const origin = "chrome-extension://" + "a".repeat(32),
  token = "b".repeat(64);
let db: DB,
  app: ReturnType<typeof createApp>,
  t: Row,
  d: Row,
  a: Row,
  headers: Row,
  auth: Row;
let calls: string[],
  perform: (path: string, body?: Row) => Promise<Row>,
  connected: boolean;
beforeEach(() => {
  db = open(":memory:");
  seed(db);
  saveProfile(db, {
    expectedVersion: 0,
    profile: { displayName: "नमस्ते Demo" },
  });
  const contact = db.prepare("SELECT * FROM contacts").get() as Row;
  const campaign = db.prepare("SELECT * FROM campaigns").get() as Row;
  write(db, "contacts", { verified: true }, contact.id);
  t = createThread(db, {
    contactId: contact.id,
    campaignId: campaign.id,
    channel: "email",
  });
  d = generate(db, { threadId: t.id, kind: "application" });
  a = action(db, d.id, "approve", { expectedRevision: 1 });
  auth = { expectedRevision: 1, approvedHash: a.approved_hash };
  connected = true;
  calls = [];
  perform = async () => ({ id: "gmail-draft", message: { id: "message" } });
  const fake: GoogleAccess = {
    ...oauth(),
    status: () => ({
      account: connected ? "test" : null,
      connected: connected ? ["gmail", "sheets"] : [],
      enabled: ["gmail", "sheets"],
      reauth: false,
      label: "t***",
    }),
    disconnect: async () => {
      connected = false;
      return true;
    },
    request: async (_, account, path, body, guard) => {
      expect(account).toBe("test");
      guard?.();
      calls.push(path);
      return perform(path, body as Row);
    },
  };
  app = createApp(db, origin, () => hash(token), true, { google: fake });
  headers = {
    Origin: origin,
    Host: "127.0.0.1:4317",
    Authorization: "Bearer " + token,
  };
});
afterEach(() => db.close());
const post = (path: string, b: Row = {}, key: string = randomUUID()) =>
  request(app)
    .post("/api/v1/" + path)
    .set(headers)
    .set("Idempotency-Key", key)
    .send(b);
const get = (path: string) =>
  request(app)
    .get("/api/v1/" + path)
    .set(headers);
const tick = async () => {
  const q = worker(db, app.locals.handlers);
  await q.tick();
  q.release();
};
const gmail = () => post("drafts/" + d.id + "/gmail", auth);
it("creates one UTF-8 draft and counts only a manual send", async () => {
  let mime = "";
  perform = async (path, body) => {
    mime = Buffer.from(body!.message.raw, "base64url").toString();
    return { id: "unique-id", message: { id: "message-id" } };
  };
  const receipt = (await gmail().expect(202)).body;
  expect((await gmail()).body.id).toBe(receipt.id);
  await tick();
  await tick();
  expect(calls).toEqual(["drafts"]);
  expect(mime).toMatch(/Content-Type: text\/plain; charset=utf-8/i);
  expect(mime).toContain("To: demo");
  expect(mime).not.toMatch(/^(bcc|cc):/im);
  expect(one(db, "drafts", d.id).status).toBe("gmail_created");
  expect((await get("dashboard")).body.outreach.sent).toBe(0);
  const body = {
    draftId: d.id,
    eventType: "message_sent",
    observedAt: now(),
    expectedVersion: 1,
    approvedHash: a.approved_hash,
    note: "Confirmed unchanged",
  };
  for (let i = 0; i < 2; i++)
    await post("threads/" + t.id + "/events", body, "confirm").expect(201);
  expect((await get("tasks")).body.items).toHaveLength(1);
  expect((await get("dashboard")).body.outreach.sent).toBe(1);
});
it("holds ambiguous Gmail create over retries", async () => {
  perform = async () => {
    throw Error("timeout");
  };
  const q = (await gmail()).body;
  await tick();
  await gmail();
  await tick();
  expect(one(db, "queue", q.id).state).toBe("uncertain");
  expect(calls).toEqual(["drafts"]);
  await post("queue/" + q.id + "/reconcile", { decision: "absent" }).expect(
    200,
  );
  expect((await gmail()).body.id).not.toBe(q.id);
});
it("blocks stale approvals before dispatch and disconnects without breaking exports", async () => {
  const q = (await gmail()).body;
  action(db, d.id, "revoke", { expectedRevision: 1, reason: "Edit" });
  await tick();
  expect(one(db, "queue", q.id).state).toBe("failed");
  expect(calls).toHaveLength(0);
  await post("integrations/google/disconnect").expect(200);
  await gmail().expect(422);
  await get("exports/applications.csv").expect(200);
});
it("holds uncertain workbook initialization instead of retrying it", async () => {
  perform = async () => {
    throw Error("timeout");
  };
  const q = (await post("integrations/sheets/initialize").expect(202)).body;
  await tick();
  await tick();
  expect(one(db, "queue", q.id).state).toBe("uncertain");
  expect(calls).toEqual([""]);
});
it("writes RAW changes once, respects reordered IDs and clears a managed deletion", async () => {
  const grids = snapshot(db);
  for (const tab of tabs) grids[tab] = [grids[tab][0]];
  perform = async (path, b) => {
    if (!path) return { spreadsheetId: "book" };
    if (path.includes("?fields"))
      return {
        spreadsheetId: "book",
        sheets: tabs.map((title, i) => ({
          properties: { title, sheetId: i + 1 },
        })),
      };
    if (path.includes("batchGet"))
      return { valueRanges: tabs.map((t) => ({ values: grids[t] })) };
    expect(b!.valueInputOption).toBe("RAW");
    for (const row of b!.data) {
      const [, tab, n] = row.range.match(/(\w+)!A(\d+)/);
      grids[tab as keyof typeof grids][Number(n) - 1] = row.values[0];
    }
    return {};
  };
  const sync = async () => {
    const q = await post("integrations/sheets/sync").expect(202);
    await tick();
    expect(one(db, "queue", q.body.id).state).toBe("done");
  };
  await post("integrations/sheets/initialize").expect(202);
  await tick();
  await sync();
  const count = calls.length;
  grids.Jobs.splice(1, 2, grids.Jobs[2], grids.Jobs[1]);
  await sync();
  expect(calls.length - count).toBe(2);
  db.prepare("DELETE FROM jobs WHERE id=?").run(grids.Jobs[1][0]);
  await sync();
  expect(grids.Jobs[1].every((v) => v === "")).toBe(true);
  expect(grids.Jobs.filter((r) => r[0])).toHaveLength(20);
});
it("fails safely on duplicate or unexpected remote IDs", () => {
  for (const remote of [
    [["id"], ["A"], ["A"]],
    [["id"], ["other"]],
    [["wrong"]],
  ])
    expect(() => plan("Jobs", [["id"], ["A"]], remote, new Set())).toThrow();
});
it("backs off for safe rate-limited sync and surfaces missing workbooks", async () => {
  perform = async () => ({ spreadsheetId: "book" });
  await post("integrations/sheets/initialize");
  await tick();
  const q = (await post("integrations/sheets/sync")).body;
  perform = async () => {
    throw Object.assign(new Problem(429, "Slow"), { retryAfterMs: 120000 });
  };
  await tick();
  expect(
    Date.parse(one(db, "queue", q.id).next_run_at) - Date.now(),
  ).toBeGreaterThan(115000);
  db.prepare("UPDATE queue SET next_run_at=? WHERE id=?").run(now(), q.id);
  perform = async () => {
    throw new Problem(404, "Gone");
  };
  await tick();
  expect(one(db, "queue", q.id).last_error_code).toBe("missing_resource");
});
it("quotes Unicode, multiline text and spreadsheet formulas without leaking notes or email", async () => {
  db.prepare("UPDATE contacts SET name=?,evidence_note=? WHERE id=?").run(
    "  =SUM(2,3)\nनमस्ते",
    "private-marker",
    t.contact_id,
  );
  const r = await get("exports/outreach.csv").expect(200);
  const rows = parse(r.text, { bom: true, columns: true });
  expect(rows[0].contact_name).toBe("'  =SUM(2,3)\nनमस्ते");
  expect(r.text).not.toMatch(/private-marker|@example|@studio/);
  await request(app)
    .get("/api/v1/exports/outreach.csv")
    .set({ Host: headers.Host, Origin: origin })
    .expect(401);
});
it("requires fresh deletion preview and keeps opt-outs suppressed", async () => {
  const scope = { scope: "contact", id: t.contact_id };
  const preview = async () =>
    (await post("privacy/delete/preview", scope)).body;
  const old = await preview();
  write(db, "contacts", { suppressed: true }, t.contact_id);
  await post("privacy/delete", {
    ...scope,
    token: old.token,
    confirm: true,
  }).expect(409);
  const c = one(db, "contacts", t.contact_id);
  const b = await preview();
  expect(b.counts.drafts).toBe(1);
  await post("privacy/delete", {
    ...scope,
    token: b.token,
    confirm: true,
  }).expect(200);
  expect(() => one(db, "drafts", d.id)).toThrow();
  await post("contacts", {
    name: "Other",
    email_normalized: c.email_normalized,
  }).expect(409);
  expect(db.prepare("SELECT count(*) n FROM jobs").get()).toEqual({ n: 20 });
});
it("rolls back scoped deletion on constraint failure", () => {
  const service = privacy(db),
    scope = { scope: "contact", id: t.contact_id };
  const { token } = service.preview(scope);
  db.exec(
    "CREATE TRIGGER prevent BEFORE DELETE ON contacts BEGIN SELECT RAISE(ABORT,'stop'); END",
  );
  expect(() =>
    db.transaction(() => service.remove({ ...scope, token, confirm: true }))(),
  ).toThrow();
  expect(one(db, "drafts", d.id).thread_id).toBe(t.id);
});
it("checks callback state, expiry and one-time use", async () => {
  const exchange = vi.fn(async () => {}),
    finish = vi.fn();
  const attempt = await loopback("expected", exchange, finish);
  expect(
    (await fetch(attempt.redirect + "?state=wrong&code=test")).status,
  ).toBe(403);
  expect(exchange).not.toHaveBeenCalled();
  const url = attempt.redirect + "?state=expected&code=ok";
  expect((await fetch(url)).status).toBe(200);
  await fetch(url).catch(() => {});
  expect(exchange).toHaveBeenCalledTimes(1);
  const denied = await loopback("expected", exchange, finish);
  await fetch(denied.redirect + "?state=expected&error=access_denied");
  expect(finish).toHaveBeenCalledWith("denied");
  await loopback("expected", exchange, finish, 10);
  await new Promise((r) => setTimeout(r, 30));
  expect(finish).toHaveBeenCalledWith("expired");
});
it("limits desktop consent to requested features and cancels the callback", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hp-pkce-"));
  const file = join(dir, "client.json");
  writeFileSync(
    file,
    JSON.stringify({
      installed: {
        client_id: "test.apps.googleusercontent.com",
        client_secret: "fake-secret",
      },
    }),
  );
  const access = oauth(dir, {
    GOOGLE_DESKTOP_JSON: file,
    GMAIL_ENABLED: "true",
    SHEETS_ENABLED: "true",
  });
  try {
    const { url } = await access.connect(["gmail"]);
    const params = new URL(url).searchParams;
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.get("scope")).toContain("gmail.compose");
    expect(params.get("scope")).not.toContain("drive.file");
    expect(url).not.toContain("fake-secret");
  } finally {
    await access.disconnect();
    rmSync(dir, { recursive: true });
  }
});
