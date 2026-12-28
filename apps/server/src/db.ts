import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
export type DB = Database.Database;
export type Row = Record<string, any>;
export const now = () => new Date().toISOString();
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export class Problem extends Error {
  constructor(
    public status: number,
    message: string,
    public existing?: string,
  ) {
    super(message);
  }
}
export function migrate(
  db: DB,
  folder = fileURLToPath(new URL("../migrations/", import.meta.url)),
) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  const seen = new Set<number>();
  const files = readdirSync(folder)
    .filter((f) => /^\d+_.+\.sql$/.test(f))
    .map((f) => ({ f, v: parseInt(f) }))
    .sort((a, b) => a.v - b.v);
  if (!files.length) throw Error("Missing migrations");
  for (const { v } of files) {
    if (seen.has(v)) throw Error("Duplicate migration");
    seen.add(v);
  }
  for (const { v, f } of files)
    db.transaction(() => {
      if (db.prepare("SELECT 1 FROM schema_migrations WHERE version=?").get(v))
        return;
      db.exec(readFileSync(join(folder, f), "utf8"));
      db.prepare("INSERT INTO schema_migrations VALUES(?,?)").run(v, now());
    }).immediate();
}
export function open(path: string): DB {
  const db = new Database(path);
  try {
    db.pragma("foreign_keys=ON");
    db.pragma("busy_timeout=5000");
    db.pragma("journal_mode=WAL");
    if (
      db.pragma("foreign_keys", { simple: true }) !== 1 ||
      (path !== ":memory:" &&
        db.pragma("journal_mode", { simple: true }) !== "wal")
    )
      throw Error("SQLite configuration failed");
    migrate(db);
    return db;
  } catch (e) {
    db.close();
    throw e;
  }
}
// Table names and column names come exclusively from route constants and strict schemas.
export function one(db: DB, table: string, id: string) {
  const row = db.prepare("SELECT * FROM " + table + " WHERE id=?").get(id) as
    Row | undefined;
  if (!row) throw new Problem(404, "Record missing");
  return row;
}
export function save(db: DB, table: string, data: Row, id?: string) {
  const values: Row = { ...data, updated_at: now() };
  if (!id) {
    values.created_at = values.updated_at;
    values.id = randomUUID();
  }
  const keys = Object.keys(values);
  if (id)
    db.prepare(
      "UPDATE " +
        table +
        " SET " +
        keys.map((k) => k + "=?").join(",") +
        " WHERE id=?",
    ).run(...Object.values(values), id);
  else
    db.prepare(
      "INSERT INTO " +
        table +
        " (" +
        keys.join(",") +
        ") VALUES (" +
        keys.map(() => "?").join(",") +
        ")",
    ).run(...Object.values(values));
  return one(db, table, id ?? values.id);
}
export function seed(db: DB) {
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM settings WHERE key='demo_seed_v1'").get())
      return;
    db.prepare(
      "INSERT OR IGNORE INTO campaigns(id,name,config_json,updated_at) VALUES(?,'Mobile','{}',?)",
    ).run(randomUUID(), now());
    for (let i = 1; i <= 4; i++) {
      const domain = "studio" + i + ".example.org";
      const co =
        (db
          .prepare("SELECT id FROM companies WHERE domain=?")
          .get(domain) as Row) ||
        save(db, "companies", {
          name: "Studio " + i,
          normalized_name: "studio " + i,
          domain,
        });
      for (let j = 1; j <= 5; j++) {
        const n = (i - 1) * 5 + j;
        const source_url = "https://" + domain + "/jobs?id=" + n;
        const email_normalized = "demo" + n + "@" + domain;
        if (
          !db.prepare("SELECT 1 FROM jobs WHERE source_url=?").get(source_url)
        )
          save(db, "jobs", {
            company_id: co.id,
            title: "Mobile Developer",
            normalized_title: "mobile developer",
            source_url,
            source_kind: "manual",
            employment_type: j % 2 ? "intern" : "fulltime",
            status: j === 4 ? "closed" : j === 5 ? "unverified" : "open",
            currency: j === 5 ? null : "INR",
            pay_period: j === 5 ? null : j % 2 ? "month" : "year",
            pay_min_minor: j === 5 ? null : j % 2 ? 2500000 : 90000000,
          });
        if (
          !db
            .prepare("SELECT 1 FROM contacts WHERE email_normalized=?")
            .get(email_normalized)
        )
          save(db, "contacts", {
            company_id: co.id,
            name: "Demo Person " + n,
            email_normalized,
            role: "Recruiter",
          });
      }
    }
    db.prepare("INSERT INTO settings VALUES('demo_seed_v1','true',?)").run(
      now(),
    );
  }).immediate();
}
