import { z } from "zod";
import { text, employment, status } from "@hp/shared";
import { type DB, type Row, now, Problem } from "./db.js";
import { profile, claims } from "./profile.js";
const filters = z.strictObject({
  campaignId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: text.optional(),
  sort: z.enum(["score", "id"]).default("id"),
  q: text.optional(),
  location: text.optional(),
  company_id: z.uuid().optional(),
  employment_type: employment.optional(),
  status: status.optional(),
  work_mode: text.optional(),
  pay_period: text.optional(),
  stage: text.optional(),
  eligibility: z.enum(["eligible", "uncertain", "ineligible"]).optional(),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  state: z.enum(["missing", "stale", "current"]).optional(),
});
const source = `WITH overview AS (
 SELECT j.*, co.name AS company, a.status AS stage, a.campaign_id AS tracked_by,a.applied_at,
 CASE WHEN m.id IS NOT NULL THEN 'current' WHEN EXISTS(SELECT 1 FROM matches h WHERE h.job_id=j.id AND h.campaign_id=@campaign) THEN 'stale' ELSE 'missing' END AS state,
 m.score,m.status AS eligibility,json_extract(m.detail_json,'$.confidence') AS confidence,
 json_extract(m.detail_json,'$.action') AS action,
 CASE WHEN m.status='eligible' THEN m.score ELSE -1 END AS rank_score,CASE WHEN m.status='eligible' THEN json_extract(m.detail_json,'$.confidence') ELSE -1 END AS rank_confidence,
 (j.status='unverified' OR (j.status='open' AND (j.verified_at IS NULL OR date(j.verified_at,'+330 minutes','+14 days')<=date(@time,'+330 minutes')))) AS needs_verify
 FROM jobs j JOIN companies co ON co.id=j.company_id
 LEFT JOIN applications a ON a.job_id=j.id
 LEFT JOIN matches m ON m.job_id=j.id AND m.campaign_id=@campaign AND m.stale_at IS NULL
 AND coalesce(json_extract(m.detail_json,'$.expires'),'9999')>@time
 ) `;
function params(db: DB, campaign?: string) {
  if (
    campaign &&
    !db.prepare("SELECT 1 FROM campaigns WHERE active=1 AND id=?").get(campaign)
  )
    throw new Problem(409, "Choose an active campaign");
  return { campaign: campaign ?? null, time: now() };
}
export function jobs(db: DB, query: unknown) {
  const f = filters.parse(query),
    where = ["1=1"],
    args: Row = params(db, f.campaignId);
  for (const name of [
    "company_id",
    "employment_type",
    "status",
    "work_mode",
    "pay_period",
    "stage",
    "eligibility",
    "state",
  ] as const) {
    if (f[name]) {
      where.push(name + "=@" + name);
      args[name] = f[name];
    }
  }
  if (f.q) {
    where.push(
      "instr(lower(title||' '||company||' '||coalesce(location,'')),lower(@q))>0",
    );
    args.q = f.q;
  }
  if (f.location) {
    where.push("instr(lower(location),lower(@location))>0");
    args.location = f.location;
  }
  if (f.minScore != null) {
    where.push("score>=@minScore AND eligibility='eligible'");
    args.minScore = f.minScore;
  }
  const ranked = f.sort === "score";
  if (f.cursor) {
    if (ranked) {
      const [score, confidence, id] = z
        .tuple([z.coerce.number().int(), z.coerce.number().int(), z.uuid()])
        .parse(f.cursor.split(":"));
      Object.assign(args, { score, confidence, id });
      where.push(
        "(-rank_score,-rank_confidence,id)>(-@score,-@confidence,@id)",
      );
    } else {
      where.push("id>@id");
      args.id = z.uuid().parse(f.cursor);
    }
  }
  const order = ranked ? "rank_score DESC,rank_confidence DESC,id" : "id";
  const items = db
    .prepare(
      source +
        "SELECT * FROM overview WHERE " +
        where.join(" AND ") +
        " ORDER BY " +
        order +
        " LIMIT @limit",
    )
    .all({ ...args, limit: f.limit + 1 }) as Row[];
  const more = items.length > f.limit;
  if (more) items.pop();
  const last = items.at(-1);
  return {
    items,
    next:
      more && last
        ? ranked
          ? [last.rank_score, last.rank_confidence, last.id].join(":")
          : last.id
        : null,
  };
}
export function dashboard(db: DB, query: unknown) {
  const { campaignId } = filters.pick({ campaignId: true }).parse(query);
  const args = params(db, campaignId);
  const counts = db
    .prepare(
      source +
        `SELECT count(*) jobs,
 count(*) FILTER(WHERE status='open' AND NOT needs_verify) verified,
 count(*) FILTER(WHERE needs_verify) verification,
 count(*) FILTER(WHERE stage='shortlisted' AND tracked_by=@campaign) shortlisted,
 count(*) FILTER(WHERE applied_at IS NOT NULL AND tracked_by=@campaign) applied,
 count(*) FILTER(WHERE state='current') matched,
 count(*) FILTER(WHERE state='stale') stale FROM overview`,
    )
    .get(args);
  const actionable = `status IN ('open','unverified') AND (stage IS NULL OR stage IN ('saved','shortlisted'))`;
  const top = db
    .prepare(
      source +
        `SELECT id,title,company,score,confidence,action FROM overview o WHERE ${actionable}
 AND status='open' AND NOT needs_verify AND eligibility='eligible' AND score>=65
 AND NOT EXISTS(SELECT 1 FROM threads t JOIN contacts c ON c.id=t.contact_id WHERE t.job_id=o.id AND (t.status<>'new' OR c.suppressed=1 OR EXISTS(SELECT 1 FROM events e WHERE e.corrected_by IS NULL AND e.entity_type='thread' AND e.entity_id=t.id AND e.event_type IN ('invitation_sent','message_sent'))))
 ORDER BY score DESC,confidence DESC,id LIMIT 5`,
    )
    .all(args);
  const review = db
    .prepare(
      source +
        `SELECT id,title,company,state,needs_verify,action FROM overview WHERE ${actionable} AND (needs_verify OR state<>'current' OR eligibility='uncertain') ORDER BY needs_verify DESC,updated_at DESC,id LIMIT 10`,
    )
    .all(args);
  return {
    outreach: db
      .prepare(
        `SELECT
 (SELECT count(*) FROM drafts WHERE status='editable') drafts,
 (SELECT count(*) FROM tasks WHERE status='pending' AND due_at<=?) due,
 (SELECT count(*) FROM events WHERE entity_type='thread' AND event_type IN ('message_sent','followup_sent') AND corrected_by IS NULL) sent`,
      )
      .get(now()),
    counts,
    top,
    review,
    hasProfile: !!profile(db).profile,
    verifiedClaims: claims(db).length,
  };
}
