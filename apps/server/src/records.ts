import { identity } from "./exports/privacy.js";
import { stopRelated } from "./outreach/events.js";
import { one, save, Problem, now, type DB, type Row } from "./db.js";
import { transitions, change } from "@hp/shared";
import { randomUUID } from "node:crypto";
const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
export function checkContact(db: DB, c: Row, id = "") {
  for (const k of [c.email_normalized, c.linkedin_url])
    if (
      k &&
      db
        .prepare("SELECT 1 FROM blocked_identities WHERE digest=?")
        .get(identity(k))
    )
      throw new Problem(409, "Contact previously opted out");
  const hits = db
    .prepare(
      "SELECT id FROM contacts WHERE id<>? AND (email_normalized=? OR linkedin_url=?)",
    )
    .all(id, c.email_normalized ?? null, c.linkedin_url ?? null) as Row[];
  if (hits.length)
    throw new Problem(
      409,
      hits.length > 1
        ? "Email and profile match different contacts"
        : "Contact already exists",
      hits[0].id,
    );
  const similar = (
    db
      .prepare("SELECT name,id FROM contacts WHERE company_id IS ? AND id<>?")
      .all(c.company_id ?? null, id) as Row[]
  ).find((r) => normalize(r.name) === normalize(c.name));
  if (similar && !c.confirmSimilar)
    throw new Problem(
      409,
      "Similar contact. Review and confirm separately",
      similar.id,
    );
}
export function write(db: DB, table: string, body: Row, id?: string) {
  const old = id ? one(db, table, id) : {};
  const merged = { ...old, ...body };
  const data = { ...body };
  delete data.confirmSimilar;
  if (!Object.keys(data).length) throw new Problem(400, "No changes");
  if (data.company_id) one(db, "companies", data.company_id);
  if (table === "companies") {
    data.normalized_name = normalize(merged.name);
    const hit = db
      .prepare(
        "SELECT id,domain FROM companies WHERE id<>? AND (domain=? OR normalized_name=?) ORDER BY domain=? DESC LIMIT 1",
      )
      .get(
        id ?? "",
        merged.domain ?? null,
        data.normalized_name,
        merged.domain ?? null,
      ) as Row;
    if (hit && merged.domain && hit.domain === merged.domain)
      throw new Problem(409, "Domain already exists", hit.id);
    if (
      hit &&
      !body.confirmSimilar &&
      old.normalized_name !== data.normalized_name
    )
      throw new Problem(
        409,
        "Similar company. Review and confirm separately",
        hit.id,
      );
  } else if (table === "jobs") {
    if (data.requirements) {
      data.requirements_json = JSON.stringify(data.requirements);
      delete data.requirements;
    }
    if (id) {
      if (old.jd_text !== merged.jd_text) {
        data.requirements_json = JSON.stringify({
          ...JSON.parse(data.requirements_json ?? old.requirements_json),
          reviewed: false,
        });
        data.status = "unverified";
      }
      db.prepare(
        "UPDATE matches SET stale_at=? WHERE job_id=? AND stale_at IS NULL",
      ).run(now(), id);
    }
    data.normalized_title = normalize(merged.title);
    const hit = db
      .prepare("SELECT id FROM jobs WHERE source_url=? AND id<>?")
      .get(merged.source_url, id ?? "") as Row;
    if (hit) throw new Problem(409, "Opening already exists", hit.id);
    if (
      merged.pay_min_minor != null &&
      merged.pay_max_minor != null &&
      merged.pay_min_minor > merged.pay_max_minor
    )
      throw new Problem(400, "Maximum below minimum pay");
    if (
      (merged.pay_min_minor != null || merged.pay_max_minor != null) &&
      (!merged.currency || !merged.pay_period)
    )
      throw new Problem(400, "Choose currency and pay period");
    if (!id && body.status && body.status !== "unverified")
      throw new Problem(400, "Save before verifying");
    if (data.status)
      data.verified_at = data.status === "unverified" ? null : now();
  } else {
    if (id && old.name === merged.name && old.company_id === merged.company_id)
      merged.confirmSimilar = true;
    checkContact(db, merged, id);
    if (old.suppressed && body.suppressed === false)
      throw new Problem(409, "Suppression cannot be cleared here");
    if (body.verified && !merged.email_normalized)
      throw new Problem(400, "Email required");
    if (id && merged.email_normalized !== old.email_normalized)
      data.email_verified_at = null;
    else if (body.verified !== undefined)
      data.email_verified_at = body.verified ? now() : null;
    delete data.verified;
    if ("suppressed" in data) data.suppressed = Number(data.suppressed);
  }
  const saved = save(db, table, data, id);
  if (table === "contacts" && saved.suppressed)
    stopRelated(db, saved.id, "contact");
  if (table === "jobs" && ["closed", "expired"].includes(saved.status))
    stopRelated(db, saved.id, "job");
  return saved;
}
export function advance(db: DB, id: string, input: unknown) {
  const b = change.parse(input);
  const a = one(db, "applications", id);
  if (a.version !== b.expectedVersion)
    throw new Problem(409, "Stage changed. Refresh and review");
  if (!transitions[a.status].includes(b.status))
    throw new Problem(409, "Invalid transition");
  if (
    b.appliedAt &&
    (b.status !== "applied" || Date.parse(b.appliedAt) > Date.now())
  )
    throw new Problem(400, "Invalid application time");
  const applied =
    b.status === "applied" ? (b.appliedAt ?? now()) : a.applied_at;
  if (
    !db
      .prepare(
        "UPDATE applications SET status=?, applied_at=?, updated_at=?,version=version+1 WHERE id=? AND version=?",
      )
      .run(b.status, applied, now(), id, b.expectedVersion).changes
  )
    throw new Problem(409, "Stale version");
  db.prepare(
    "INSERT INTO events(id,entity_type,entity_id,event_type,payload_json,actor,created_at) VALUES(?,'application',?,'status_changed',?,'user',?)",
  ).run(
    randomUUID(),
    id,
    JSON.stringify({ from: a.status, to: b.status }),
    now(),
  );
  if (["closed", "rejected", "withdrawn", "offer"].includes(b.status))
    db.prepare(
      "UPDATE tasks SET status='cancelled',version=version+1,updated_at=? WHERE application_id=? AND status='pending'",
    ).run(now(), id);
  return one(db, "applications", id);
}
