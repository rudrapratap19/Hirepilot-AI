import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { migrate, save, seed } from "../src/db.js";
import { expect, it, beforeEach, afterEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { preset } from "@hp/shared";
import { open, hash, type DB, type Row } from "../src/db.js";
import { createApp } from "../src/app.js";
const token = "a".repeat(64),
  origin = "chrome-extension://" + "c".repeat(32);
let db: DB, app: ReturnType<typeof createApp>;
beforeEach(() => {
  db = open(":memory:");
  app = createApp(db, origin, () => hash(token));
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
});
const call = (
  method: "get" | "put" | "post" | "patch",
  path: string,
  body?: Row,
  key: string = randomUUID(),
) => {
  const r = request(app)
    [method]("/api/v1/" + path)
    .set({
      Host: "127.0.0.1:4317",
      Origin: origin,
      Authorization: "Bearer " + token,
      "Idempotency-Key": key,
    });
  return body ? r.send(body) : r;
};
const person = { profile: { displayName: "Demo" }, expectedVersion: 0 };
const claim = {
  claimText: "Demo Flutter map",
  tags: ["flutter", "mobile"],
  kind: "project",
  verified: true,
  evidenceRef: "sample",
  expectedVersion: 1,
};
const campaign = { name: "Mobile", active: true, config: preset("Mobile") };
async function prepare() {
  await call("put", "profile", person).expect(200);
  const evidence = (await call("post", "profile/claims", claim).expect(201))
    .body;
  const c = (await call("post", "campaigns", campaign).expect(201)).body;
  const company = (await call("post", "companies", { name: "Sample" })).body;
  const ids: string[] = [];
  for (const i of [1, 2]) {
    const j = await call("post", "jobs", {
      title: "Flutter",
      company_id: company.id,
      employment_type: "intern",
      location: "India",
      source_kind: "manual",
      source_url: "https://example.org/jobs?id=" + i,
      requirements: {
        required: ["flutter"],
        domains: ["mobile"],
        location: "met",
        seniority: "unrestricted",
        authorization: "met",
        reviewed: true,
      },
    }).expect(201);
    await call("patch", "jobs/" + j.body.id, { status: "open" }).expect(200);
    ids.push(j.body.id);
  }
  return {
    evidence,
    ids,
    cid: c.id,
    query: "?campaignId=" + c.id,
    body: { campaignId: c.id },
  };
}
it("maintains version and revokes edited evidence", async () => {
  expect((await call("get", "profile")).body.version).toBe(0);
  await call("put", "profile", person).expect(200);
  await call("put", "profile", person).expect(409);
  const first = await call("post", "profile/claims", claim, "same").expect(201);
  await call("post", "profile/claims", claim, "same").expect(201);
  const edited = await call("patch", "profile/claims/" + first.body.id, {
    expectedVersion: 2,
    tags: ["dart"],
    verified: true,
  }).expect(200);
  expect(edited.body).toMatchObject({ verified: false, version: 3 });
  await call("patch", "profile/claims/" + first.body.id, {
    expectedVersion: 2,
    verified: true,
  }).expect(409);
});
it("ranks and pages equal scores, invalidates claims and isolates campaigns", async () => {
  const { ids, query, body, evidence } = await prepare();
  const path = "jobs/" + ids[0] + "/match";
  const first = await call("post", path, body, "key").expect(201);
  expect(first.body).toMatchObject({
    score: 95,
    confidence: 90,
    status: "eligible",
  });
  expect((await call("post", path, body)).body.id).toBe(first.body.id);
  await call("post", "jobs/" + ids[1] + "/match", body, "key").expect(409);
  await call("post", "jobs/" + ids[1] + "/match", body).expect(201);
  const dashboard = async () =>
    (await call("get", "dashboard" + query).expect(200)).body;
  expect((await dashboard()).top).toHaveLength(2);
  const list =
    "jobs" + query + "&limit=1&sort=score&minScore=80&location=india";
  const a = (await call("get", list).expect(200)).body;
  const b = (await call("get", list + "&cursor=" + a.next).expect(200)).body;
  expect(a.items[0].id).not.toBe(b.items[0].id);
  const other = await call("post", "campaigns", { ...campaign, name: "SDE" });
  expect(
    (await call("get", "dashboard?campaignId=" + other.body.id)).body.top,
  ).toHaveLength(0);
  await call("patch", "profile/claims/" + evidence.id, {
    expectedVersion: 2,
    verified: false,
  }).expect(200);
  expect((await dashboard()).counts.stale).toBe(2);
  await call("post", path, body, "key").expect(201);
  expect((await call("get", path + query)).body.state).toBe("stale");
  expect((await call("post", path, body)).body.matched).toEqual([]);
  expect((await dashboard()).top).toHaveLength(0);
});
it("preserves historical applications while blocking inactive campaigns", async () => {
  const { cid, body, ids } = await prepare();
  await call("post", "applications", { ...body, jobId: ids[0] }).expect(201);
  await call("patch", "campaigns/" + cid, {
    expectedVersion: 1,
    active: false,
  }).expect(200);
  await call("patch", "campaigns/" + cid, {
    expectedVersion: 1,
    active: true,
  }).expect(409);
  await call("post", "applications", { ...body, jobId: ids[1] }).expect(409);
  expect((await call("get", "campaigns")).body.items).toHaveLength(0);
  expect((await call("get", "applications")).body.items[0].campaign_id).toBe(
    cid,
  );
});
it("expires overnight and removes closed jobs and outdated requirements", async () => {
  const { ids, query, body } = await prepare();
  const path = "jobs/" + ids[0];
  await call("post", path + "/match", body).expect(201);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 15 * 86400000);
  expect((await call("get", "dashboard" + query)).body.top).toHaveLength(0);
  expect((await call("get", path + "/match" + query)).body.state).toBe("stale");
  await call("patch", path, { jd_text: "changed" }).expect(200);
  expect((await call("post", path + "/match", body)).body.status).toBe(
    "uncertain",
  );
  await call("patch", path, { status: "closed" }).expect(200);
  expect(
    (await call("get", "dashboard" + query)).body.review.some(
      (j: Row) => j.id === ids[0],
    ),
  ).toBe(false);
});
it("upgrades the original Mobile campaign without replacing a tracked application", async () => {
  db.close();
  db = new Database(":memory:");
  db.exec(
    readFileSync(
      new URL("../migrations/001_initial.sql", import.meta.url),
      "utf8",
    ),
  );
  db.exec("INSERT INTO schema_migrations VALUES(1,'2026-01-01')");
  seed(db);
  const c = db.prepare("SELECT id FROM campaigns").get() as Row;
  const j = db.prepare("SELECT id FROM jobs").get() as Row;
  const a = save(db, "applications", { job_id: j.id, campaign_id: c.id });
  migrate(db);
  migrate(db);
  app = createApp(db, origin, () => hash(token));
  expect((await call("get", "campaigns")).body.items[0]).toMatchObject({
    id: c.id,
    config: { weights: { skills: 35 } },
  });
  expect((await call("get", "applications/" + a.id)).body.campaign_id).toBe(
    c.id,
  );
});
it("enforces campaign weights and PUT controls", async () => {
  const base = "/api/v1/profile";
  await request(app)
    .options(base)
    .set({ Host: "127.0.0.1:4317", Origin: origin })
    .expect(204)
    .expect("Access-Control-Allow-Methods", /PUT/);
  await request(app)
    .put(base)
    .set({
      Host: "127.0.0.1:4317",
      Origin: origin,
      Authorization: "Bearer " + token,
    })
    .type("text")
    .send("bad")
    .expect(415);
  const bad = preset("SDE");
  bad.weights.pay = 1;
  await call("post", "campaigns", { ...campaign, config: bad }).expect(400);
});
it("keeps other campaigns current and reuses a previous match after a job edit", async () => {
  const { ids, cid, body, query } = await prepare();
  const other = (
    await call("post", "campaigns", {
      ...campaign,
      name: "SDE",
      config: preset("SDE"),
    })
  ).body;
  const job = "jobs/" + ids[0],
    path = job + "/match";
  const a = (await call("post", path, body)).body;
  await call("patch", job, { title: "Second title" }).expect(200);
  await call("post", path, body).expect(201);
  await call("patch", job, { title: "Flutter" }).expect(200);
  expect((await call("post", path, body)).body.id).toBe(a.id);
  await call("post", path, { campaignId: other.id }).expect(201);
  await call("patch", "campaigns/" + cid, {
    expectedVersion: 1,
    name: "New Mobile",
  }).expect(200);
  expect((await call("get", path + query)).body.state).toBe("stale");
  expect((await call("get", path + "?campaignId=" + other.id)).body.state).toBe(
    "current",
  );
});
