import { expect, it, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { type DB, type Row, open, seed, hash, now } from "../src/db.js";
import { saveProfile } from "../src/profile.js";
import { createApp } from "../src/app.js";
const token = "c".repeat(64),
  origin = "chrome-extension://" + "d".repeat(32);
let db: DB,
  app: ReturnType<typeof createApp>,
  dir: string,
  contactId: string,
  campaignId: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hp-outreach-"));
  db = open(join(dir, "pilot.sqlite"));
  seed(db);
  saveProfile(db, {
    expectedVersion: 0,
    profile: { displayName: "Sample Candidate" },
  });
  contactId = (db.prepare("SELECT id FROM contacts LIMIT 1").get() as Row).id;
  campaignId = (db.prepare("SELECT id FROM campaigns").get() as Row).id;
  db.prepare(
    "UPDATE contacts SET email_verified_at=?,linkedin_url=? WHERE id=?",
  ).run(now(), "https://www.linkedin.com/in/demo", contactId);
  app = createApp(db, origin, () => hash(token), true, { attachments: dir });
});
afterEach(() => {
  vi.useRealTimers();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
function call(
  path: string,
  b?: Row,
  key: string = randomUUID(),
  method: "post" | "patch" | "get" = b ? "post" : "get",
) {
  const req = request(app)
    [method]("/api/v1/" + path)
    .set({
      Host: "127.0.0.1:4317",
      Origin: origin,
      Authorization: "Bearer " + token,
      "Idempotency-Key": key,
    });
  return b ? req.send(b) : req;
}
async function setup(channel = "email") {
  const t = (
    await call("threads", { contactId, campaignId, channel }).expect(201)
  ).body;
  const d = (
    await call("drafts", {
      threadId: t.id,
      kind: channel === "email" ? "application" : "connection_note",
    }).expect(201)
  ).body;
  const path = "drafts/" + d.id;
  const a = (await call(path + "/approve", { expectedRevision: 1 }).expect(201))
    .body;
  const auth = { expectedRevision: 1, approvedHash: a.approved_hash };
  return { t, d, path, auth, events: "threads/" + t.id + "/events" };
}
it("copies without sending and rejects changed or expired revisions", async () => {
  const { path, auth, d } = await setup();
  await call(path + "/validate-copy", auth).expect(200);
  await call(path + "/copy-audit", auth).expect(201);
  expect((await call("dashboard")).body.outreach.sent).toBe(0);
  const patch = { expectedRevision: 1, body: d.body + "!", subject: d.subject };
  await call(path, patch, "p", "patch").expect(200);
  await call(path, patch, "p", "patch").expect(409);
  await call(path + "/validate-copy", auth).expect(409);
  const a = (await call(path + "/approve", { expectedRevision: 2 })).body;
  const next = { expectedRevision: 2, approvedHash: a.approved_hash };
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.parse(a.expires_at) - 60000);
  await call(path + "/validate-copy", next).expect(200);
  vi.setSystemTime(Date.parse(a.expires_at));
  await call(path + "/validate-copy", next).expect(409);
});
it("invalidates changed PDF bytes and recipient", async () => {
  const { path, auth, d } = await setup();
  writeFileSync(join(dir, "cv.pdf"), "%PDF-1.4 sample");
  await call(
    path,
    {
      expectedRevision: 1,
      subject: d.subject,
      body: d.body,
      attachment: "cv.pdf",
    },
    "file",
    "patch",
  ).expect(200);
  const a = (await call(path + "/approve", { expectedRevision: 2 })).body;
  writeFileSync(join(dir, "cv.pdf"), "%PDF-1.4 changed");
  await call(path + "/validate-copy", {
    expectedRevision: 2,
    approvedHash: a.approved_hash,
  }).expect(409);
  await call(
    "contacts/" + contactId,
    { email_normalized: "replacement@example.org" },
    "change",
    "patch",
  ).expect(200);
  await call(path + "/validate-copy", auth).expect(409);
});
it("deduplicates manual events and preserves snoozes until reply", async () => {
  const { events, t, d, auth } = await setup();
  const b = {
    eventType: "message_sent",
    expectedVersion: 1,
    observedAt: now(),
    draftId: d.id,
    approvedHash: auth.approvedHash,
  };
  await call(events, { ...b, eventType: "invitation_sent" }).expect(409);
  for (let i = 0; i < 2; i++) await call(events, b, "send").expect(201);
  const todo = (await call("tasks")).body.items;
  expect(todo).toHaveLength(1);
  expect(Date.parse(todo[0].due_at) - Date.parse(b.observedAt)).toBe(
    7 * 86400000,
  );
  expect((await call("dashboard")).body.outreach.sent).toBe(1);
  await call("tasks/" + todo[0].id + "/snooze", {
    expectedVersion: 1,
    dueAt: new Date(Date.now() + 8 * 86400000).toISOString(),
  }).expect(201);
  await call(events, {
    eventType: "reply_received",
    expectedVersion: 2,
    observedAt: now(),
  }).expect(201);
  expect((await call("tasks")).body.items).toHaveLength(0);
  expect((await call("threads/" + t.id)).body.events).toHaveLength(2);
  expect((await call("applications")).body.items).toHaveLength(0);
});
it("requires review, records LinkedIn manually, blocks repeat outreach and opt-outs", async () => {
  const { events, t, d, auth } = await setup("linkedin");
  const input = { contactId, campaignId, channel: "linkedin" };
  expect((await call("threads", input)).body.id).toBe(t.id);
  await call("threads", { ...input, channel: "email" }).expect(409);
  await call(events, {
    eventType: "invitation_sent",
    expectedVersion: 1,
    draftId: d.id,
    approvedHash: auth.approvedHash,
    observedAt: now(),
  }).expect(201);
  await call(events, {
    eventType: "acceptance_confirmed",
    expectedVersion: 2,
    observedAt: now(),
  }).expect(201);
  expect((await call("tasks")).body.items[0].type).toBe("review");
  await call(events, {
    eventType: "message_sent",
    expectedVersion: 3,
    note: "Manual hello",
    observedAt: now(),
  }).expect(201);
  await call(events, {
    eventType: "followup_sent",
    expectedVersion: 4,
    note: "One followup",
    observedAt: now(),
  }).expect(201);
  await call(events, {
    eventType: "followup_sent",
    expectedVersion: 5,
    note: "Duplicate",
    observedAt: now(),
  }).expect(409);
  await call(
    "contacts/" + contactId,
    { suppressed: true },
    "stop",
    "patch",
  ).expect(200);
  await call("drafts", { threadId: t.id, kind: "followup" }).expect(409);
  expect((await call("tasks")).body.items).toHaveLength(0);
});
it("rolls back an event and can correct an external confirmation", async () => {
  const { events, t } = await setup();
  const body = {
    eventType: "message_sent",
    expectedVersion: 1,
    observedAt: now(),
    note: "Personal email",
  };
  db.exec(
    "CREATE TRIGGER fail BEFORE INSERT ON tasks BEGIN SELECT RAISE(ABORT,'stop'); END",
  );
  await call(events, body).expect(409);
  expect((await call("threads/" + t.id)).body.events).toHaveLength(0);
  db.exec("DROP TRIGGER fail");
  await call(events, body).expect(201);
  await call(events, {
    eventType: "status_corrected",
    expectedVersion: 2,
    note: "Wrong contact",
    observedAt: now(),
  }).expect(201);
  expect((await call("dashboard")).body.outreach.sent).toBe(0);
  expect((await call("tasks")).body.items).toHaveLength(0);
});
it("uses only a fresh job match, then stops on evidence revocation and job closure", async () => {
  const contact = (await call("contacts/" + contactId)).body;
  const job = (await call("jobs?company_id=" + contact.company_id)).body
    .items[0];
  const claim = (
    await call("profile/claims", {
      expectedVersion: 1,
      kind: "project",
      verified: true,
      tags: ["flutter"],
      claimText: "Built a Flutter app",
      evidenceRef: "Sample project",
    }).expect(201)
  ).body;
  await call(
    "jobs/" + job.id,
    {
      status: "open",
      requirements: {
        reviewed: true,
        required: ["flutter"],
        authorization: "met",
        seniority: "met",
      },
    },
    "j",
    "patch",
  ).expect(200);
  const t = (
    await call("threads", {
      contactId,
      campaignId,
      jobId: job.id,
      channel: "email",
    }).expect(201)
  ).body;
  const input = { threadId: t.id, kind: "application" };
  await call("drafts", input).expect(422);
  await call("jobs/" + job.id + "/match", { campaignId }).expect(201);
  const d = (await call("drafts", input).expect(201)).body;
  expect(d.body).toContain("Built a Flutter app");
  const approved = (
    await call("drafts/" + d.id + "/approve", { expectedRevision: 1 }).expect(
      201,
    )
  ).body;
  await call(
    "profile/claims/" + claim.id,
    { expectedVersion: 2, verified: false },
    "c",
    "patch",
  ).expect(200);
  await call("drafts/" + d.id + "/validate-copy", {
    expectedRevision: 1,
    approvedHash: approved.approved_hash,
  }).expect(422);
  await call("threads/" + t.id + "/events", {
    eventType: "message_sent",
    expectedVersion: 1,
    note: "Separate external message",
    observedAt: now(),
  }).expect(201);
  await call("jobs/" + job.id, { status: "closed" }, "closing", "patch").expect(
    200,
  );
  expect((await call("tasks")).body.items).toHaveLength(0);
});
it("revokes approval with an audit reason, rejects header injection", async () => {
  const { d, path, auth } = await setup();
  await call(path + "/revoke", {
    expectedRevision: 1,
    reason: "Check wording",
  }).expect(201);
  await call(path + "/validate-copy", auth).expect(409);
  await call(
    path,
    { expectedRevision: 1, subject: "Test\nBcc: x@example.org", body: d.body },
    "bad",
    "patch",
  ).expect(200);
  await call(path + "/approve", { expectedRevision: 2 }).expect(422);
});
