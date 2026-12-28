import { readdirSync } from "node:fs";
import { describe, it, beforeEach, afterEach, expect, vi } from "vitest";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import request from "supertest";
import { createApp } from "../src/app.js";
import { open, migrate, seed, hash, type DB } from "../src/db.js";
import { storage } from "../src/config.js";
import { contact, minor } from "@hp/shared";
const origin = "chrome-extension://" + "a".repeat(32),
  host = "127.0.0.1:4317",
  token = "b".repeat(64);
const auth = { Host: host, Origin: origin, Authorization: "Bearer " + token };
let db: DB, app: ReturnType<typeof createApp>, dir: string, secret: string;
const count = (table: string) =>
  (db.prepare("SELECT count(*) n FROM " + table).get() as { n: number }).n;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hirepilot-test-"));
  db = open(join(dir, "test.sqlite"));
  secret = hash(token);
  app = createApp(db, origin, () => secret);
});
afterEach(() => {
  vi.useRealTimers();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
const get = (path: string) =>
  request(app)
    .get("/api/v1/" + path)
    .set(auth);
const post = (path: string, b: object, key: string = randomUUID()) =>
  request(app)
    .post("/api/v1/" + path)
    .set(auth)
    .set("Idempotency-Key", key)
    .send(b);
const patch = (path: string, b: object) =>
  request(app)
    .patch("/api/v1/" + path)
    .set(auth)
    .send(b);
const preview = (csv: string) =>
  request(app)
    .post("/api/v1/contacts/import/preview")
    .set(auth)
    .type("text/csv")
    .send(csv);
describe("pairing", () => {
  it("allows health and approved preflight only", async () => {
    await request(app)
      .get("/health")
      .set("Host", host)
      .expect(200, { ready: true });
    await request(app)
      .options("/api/v1/session")
      .set({ Host: host, Origin: origin })
      .expect(204)
      .expect("Access-Control-Allow-Origin", origin);
    await get("session").set("Origin", "https://example.org").expect(403);
    await get("session").unset("Origin").expect(403);
    await get("session").set("Host", "example.org").expect(403);
    await get("session").unset("Authorization").expect(401);
    await get("session").expect(200);
    secret = hash("c".repeat(64));
    await get("session").expect(401);
    await get("session")
      .set("Authorization", "Bearer " + "c".repeat(64))
      .expect(200);
  });
  it("rejects invalid writes and oversized input", async () => {
    await post("companies", { name: "A", id: "inject" }).expect(400);
    await post("companies", { name: "a".repeat(70000) }).expect(413);
    await post("companies", { name: "A" }).set("Origin", "null").expect(403);
    await post("companies", { name: "A" })
      .set("Content-Type", "text/plain")
      .send("")
      .expect(415);
    expect(count("companies")).toBe(0);
  });
});
describe("storage", () => {
  it("migrates once and rolls back broken migration", () => {
    migrate(db);
    const versions = readdirSync(new URL("../migrations/", import.meta.url))
      .filter((f) => f.endsWith(".sql"))
      .map((f) => parseInt(f));
    expect(count("schema_migrations")).toBe(versions.length);
    writeFileSync(
      join(dir, Math.max(...versions) + 1 + "_invalid.sql"),
      "CREATE TABLE incomplete(id TEXT); INVALID;",
    );
    expect(() => migrate(db, dir)).toThrow();
    expect(() => count("incomplete")).toThrow();
    expect(count("schema_migrations")).toBe(versions.length);
  });
  it("isolates demo storage and prevents overlap", () => {
    expect(() => storage(dir, "data/demo/sub", true)).toThrow();
    expect(() => storage(dir, "data", true)).toThrow();
    expect(() => storage(dir, "../outside", false)).toThrow();
    expect(storage(dir, "data/personal", true)).toBe(join(dir, "data", "demo"));
  });
  it("reopens seeded data with WAL and constraints", () => {
    seed(db);
    seed(db);
    db.close();
    db = open(join(dir, "test.sqlite"));
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(count("jobs")).toBe(20);
    expect(count("contacts")).toBe(20);
    expect(() => db.exec("DELETE FROM companies")).toThrow();
    expect(
      db
        .prepare(
          "SELECT c.name FROM companies c JOIN jobs j ON c.id=j.company_id",
        )
        .all(),
    ).toHaveLength(20);
  });
  it("replays requests and rolls back response failures", async () => {
    const a = await post("companies", { name: "Test" }, "key").expect(201);
    expect((await post("companies", { name: "Test" }, "key")).body).toEqual(
      a.body,
    );
    await post("companies", { name: "Other" }, "key").expect(409);
    db.exec(
      "CREATE TRIGGER fail BEFORE INSERT ON idempotency BEGIN SELECT RAISE(ABORT,'stop'); END",
    );
    await post("companies", { name: "Other" }).expect(409);
    expect(count("companies")).toBe(1);
  });
});
describe("capture", () => {
  it("normalizes links, keeps IDs, validates money and pages", async () => {
    const co = (
      await post("companies", { name: "Example", domain: "EXAMPLE.org" })
    ).body;
    await post("companies", { name: "Other", domain: "example.org" }).expect(
      409,
    );
    const job = {
      company_id: co.id,
      title: "Flutter",
      source_kind: "manual",
      employment_type: "intern",
      source_url: "https://example.org/jobs?id=41",
      currency: "INR",
      pay_period: "month",
      pay_min_minor: minor("25000.05"),
    };
    expect(job.pay_min_minor).toBe(2500005);
    await post("jobs", { ...job, company_id: randomUUID() }).expect(404);
    await post("jobs", { ...job, pay_max_minor: 1 }).expect(400);
    await post("jobs", {
      ...job,
      source_url: "https://u:p@example.org/",
    }).expect(400);
    const saved = await post("jobs", {
      ...job,
      source_url: job.source_url + "&utm_source=x",
    }).expect(201);
    await patch("jobs/" + saved.body.id, { status: "open" }).expect(200);
    await post("jobs", job).expect(409);
    await post("jobs", {
      ...job,
      source_url: "https://example.org/jobs?id=42",
    }).expect(201);
    const page = (await get("jobs?limit=1")).body;
    expect((await get("jobs?cursor=" + page.next)).body.items).toHaveLength(1);
    expect((await get("jobs?status=open")).body.items).toHaveLength(1);
  });
  it("preserves aliases, review, suppression and verification", async () => {
    const c = contact.parse({
      name: "A",
      linkedin_url: "https://linkedin.com/in/demo/?utm=2",
      email_normalized: "team+test@EXAMPLE.org",
      verified: true,
    });
    expect(c.linkedin_url).toBe("https://www.linkedin.com/in/demo");
    expect(c.email_normalized).toBe("team+test@example.org");
    const a = (await post("contacts", c).expect(201)).body;
    expect(a.email_verified_at).toBeTruthy();
    await post("contacts", { name: "A" }).expect(409);
    await post("contacts", { name: "A", confirmSimilar: true }).expect(201);
    await post("contacts", { name: "B" }).expect(201);
    const path = "contacts/" + a.id;
    expect(
      (
        await patch(path, {
          email_normalized: "other@example.org",
          suppressed: true,
        })
      ).body.email_verified_at,
    ).toBeNull();
    await patch(path, { suppressed: false }).expect(409);
  });
  it("keeps stages versioned and atomic", async () => {
    seed(db);
    const input = {
      jobId: (await get("jobs")).body.items[0].id,
      campaignId: (await get("campaigns")).body.items[0].id,
    };
    const a = (await post("applications", input).expect(201)).body;
    await post("applications", input).expect(409);
    const path = "applications/" + a.id + "/status";
    await patch(path, { status: "offer", expectedVersion: 1 }).expect(409);
    await patch(path, { status: "shortlisted", expectedVersion: 1 }).expect(
      200,
    );
    await patch(path, { status: "closed", expectedVersion: 1 }).expect(409);
    expect(count("events")).toBe(1);
    const result = await patch(path, {
      status: "applied",
      expectedVersion: 2,
    }).expect(200);
    expect(result.body.version).toBe(3);
    expect(result.body.applied_at).toBeTruthy();
    db.exec(
      "CREATE TRIGGER stop BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT,'stop'); END",
    );
    await patch(path, { status: "screening", expectedVersion: 3 }).expect(409);
    expect((await get("applications/" + a.id)).body.status).toBe("applied");
  });
});
describe("CSV", () => {
  const sample =
    'name,email,role\nA,a@example.org,"Dev, Mobile"\nB,b@example.org,HR\nC,b@EXAMPLE.org,HR\nD,bad,HR';
  const path = "contacts/import/commit";
  it("previews without writes and replays exactly once", async () => {
    const { rows, token } = (await preview(sample).expect(200)).body;
    expect(rows.map((r: any) => r.status)).toEqual([
      "valid",
      "valid",
      "duplicate",
      "invalid",
    ]);
    expect(count("contacts")).toBe(0);
    await post(path, { token, rows: [3] }).expect(400);
    for (let i = 0; i < 2; i++)
      await post(path, { token, rows: [1, 2] }, "csv").expect(201);
    expect(count("contacts")).toBe(2);
    await post(path, { token, rows: [1] }).expect(409);
    expect(
      (await preview(sample)).body.rows.some((r: any) => r.selectable),
    ).toBe(false);
  });
  it("rolls back when a late conflict occurs", async () => {
    const { token } = (await preview(sample)).body;
    await post("contacts", {
      name: "New",
      email_normalized: "b@example.org",
    }).expect(201);
    await post(path, { token, rows: [1, 2] }).expect(409);
    expect(count("contacts")).toBe(1);
  });
  it("rejects expired previews and invalid input", async () => {
    await preview("foo\na").expect(400);
    await preview("name\n" + "a\n".repeat(501)).expect(400);
    const { token } = (await preview(sample)).body;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 610000);
    await post(path, { token, rows: [1] }).expect(409);
  });
});
