import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requirements } from "@hp/shared";
import { type DB, type Row, Problem, one, now, hash } from "../db.js";
import { profile, claims, campaign } from "../profile.js";
import { evaluate } from "./score.js";
const version = "rules-1";
const input = z.strictObject({
  campaignId: z.uuid(),
  useAi: z.literal(false).optional(),
});
export function match(db: DB, id: string, body: unknown) {
  const { campaignId } = input.parse(body);
  const c = campaign(one(db, "campaigns", campaignId)),
    p = profile(db);
  if (!c.active) throw new Problem(422, "Choose an active campaign");
  if (!p.profile) throw new Problem(422, "Save a profile before matching");
  const job = one(db, "jobs", id),
    evidence = claims(db);
  const r = requirements.parse(JSON.parse(job.requirements_json));
  r.years = [...new Set(r.years)].sort();
  const time = now();
  const result = evaluate(job, r, p.profile, evidence, c.config, time);
  const key = hash(
    JSON.stringify([
      version,
      {
        ...job,
        updated_at: undefined,
        created_at: undefined,
        requirements_json: r,
      },
      p.version,
      c.version,
      evidence.map((e) => e.id),
      result.expires,
    ]),
  );
  const detail = {
    ...result,
    version,
    profileVersion: p.version,
    campaignVersion: c.version,
    evidence: evidence
      .filter((e) => result.parts.some((v) => v.ids.includes(e.id)))
      .map((e) => ({ id: e.id, text: e.claimText, ref: e.evidenceRef })),
  };
  db.prepare(
    "UPDATE matches SET stale_at=? WHERE job_id=? AND campaign_id=? AND stale_at IS NULL AND input_hash<>?",
  ).run(time, id, campaignId, key);
  const prev = db
    .prepare(
      "SELECT id FROM matches WHERE job_id=? AND campaign_id=? AND input_hash=?",
    )
    .get(id, campaignId, key) as Row;
  if (prev)
    db.prepare("UPDATE matches SET stale_at=NULL WHERE id=?").run(prev.id);
  else
    db.prepare(
      "INSERT INTO matches(id,job_id,campaign_id,input_hash,score,status,detail_json,created_at) VALUES(?,?,?,?,?,?,?,?)",
    ).run(
      randomUUID(),
      id,
      campaignId,
      key,
      result.score,
      result.status,
      JSON.stringify(detail),
      time,
    );
  return current(db, id, campaignId);
}
export function current(db: DB, id: string, campaignId: string) {
  one(db, "jobs", id);
  const row = db
    .prepare(
      "SELECT * FROM matches WHERE job_id=? AND campaign_id=? ORDER BY stale_at IS NULL DESC, created_at DESC LIMIT 1",
    )
    .get(id, campaignId) as Row;
  if (!row) return { state: "missing" };
  const data = JSON.parse(row.detail_json);
  if (row.stale_at || (data.expires && data.expires <= now()))
    return { state: "stale" };
  return { state: "current", id: row.id, ...data };
}
