import { threadInput } from "@hp/shared";
import { hash, one, Problem, save, type DB, type Row } from "../db.js";
import { claims, profile } from "../profile.js";
import { current } from "../matching/service.js";
export function check(ok: unknown, message: string, status = 409): asserts ok {
  if (!ok) throw new Problem(status, message);
}
export function history(db: DB, id: string) {
  const contact = one(db, "contacts", id);
  const items = db
    .prepare(
      `SELECT t.*,co.name company,j.title,c.name campaign,
 (SELECT count(*) FROM drafts WHERE thread_id=t.id AND status IN ('editable','approved')) outstanding
 FROM threads t JOIN campaigns c ON c.id=t.campaign_id LEFT JOIN jobs j ON t.job_id=j.id
 LEFT JOIN companies co ON co.id=coalesce(j.company_id,?) WHERE contact_id=? ORDER BY t.updated_at DESC,t.id`,
    )
    .all(contact.company_id, id) as Row[];
  return { items, review: hash(JSON.stringify([contact, items])) };
}
export function available(db: DB, t: Row) {
  const contact = one(db, "contacts", t.contact_id);
  check(
    !contact.suppressed &&
      !["closed", "declined", "suppressed", "replied"].includes(t.status),
    "Outreach stopped",
  );
  check(one(db, "campaigns", t.campaign_id).active, "Campaign inactive");
  if (t.job_id)
    check(
      one(db, "jobs", t.job_id).status === "open",
      "Verify the opening first",
    );
  const other = db
    .prepare(
      "SELECT 1 FROM threads WHERE contact_id=? AND id<>? AND (status IN ('declined','suppressed') OR (job_id IS ? AND (status IN ('invited','messaged','replied') OR last_contact_at IS NOT NULL)))",
    )
    .get(t.contact_id, t.id ?? "", t.job_id);
  check(!other, "Contact already approached or declined. Review history.");
  return contact;
}
export function createThread(db: DB, input: unknown) {
  const v = threadInput.parse(input),
    h = history(db, v.contactId);
  const existing = h.items.find(
    (t) =>
      t.channel === v.channel &&
      (v.jobId
        ? t.job_id === v.jobId
        : !t.job_id && t.campaign_id === v.campaignId),
  );
  if (existing) return existing;
  const t = {
    contact_id: v.contactId,
    job_id: v.jobId ?? null,
    campaign_id: v.campaignId,
    channel: v.channel,
    status: "new",
  };
  const c = available(db, t);
  if (
    h.items.length ||
    (v.jobId && c.company_id !== one(db, "jobs", v.jobId).company_id)
  )
    check(
      h.review === v.reviewedHistory,
      "Review current contact history and company before continuing",
    );
  return save(db, "threads", t);
}
export function allowedKind(t: Row) {
  if (t.status === "messaged" && !t.followup_count) return "followup";
  if (t.status === "new")
    return t.channel === "email" ? "application" : "connection_note";
  if (t.channel === "linkedin" && t.status === "accepted") return "intro";
  return null;
}
export function context(db: DB, id: string, kind: string, ids?: string[]) {
  const t = one(db, "threads", id),
    c = available(db, t),
    p = profile(db);
  check(p.profile, "Save a profile first", 422);
  check(allowedKind(t) === kind, "Draft kind does not match the conversation");
  const job = t.job_id ? one(db, "jobs", t.job_id) : null;
  const company =
    (job?.company_id ?? c.company_id)
      ? one(db, "companies", job?.company_id ?? c.company_id)
      : null;
  const m = job ? current(db, t.job_id, t.campaign_id) : null;
  if (m)
    check(
      m.state === "current" && m.status === "eligible" && m.expires,
      "Verify and recalculate an eligible match before drafting",
      422,
    );
  const relevant = claims(db).filter(
    (a) => !m || m.evidence.some((e: Row) => e.id === a.id),
  );
  const selected = ids
    ? relevant.filter((a) => ids.includes(a.id))
    : relevant.slice(0, 2);
  check(
    !ids || selected.length === ids.length,
    "Evidence changed. Generate a fresh draft.",
    422,
  );
  const recipient = t.channel === "email" ? c.email_normalized : c.linkedin_url;
  const fingerprint = hash(
    JSON.stringify([
      t,
      c,
      job,
      company,
      p.version,
      one(db, "campaigns", t.campaign_id).version,
      m?.id,
      selected,
    ]),
  );
  return {
    t,
    c,
    job,
    company,
    relevant,
    selected,
    recipient,
    fingerprint,
    sender: p.profile.displayName,
  };
}
export function template(x: ReturnType<typeof context>, kind: string) {
  const name = x.c.name.split(/\s+/)[0];
  const target = x.job
    ? x.job.title + " at " + x.company?.name
    : "your work" + (x.company ? " at " + x.company.name : "");
  const topic = x.job ? "the " + target : target;
  const proof = x.selected
    .map((a) => a.claimText.replace(/[.!]+$/, "") + ".")
    .join(" ");
  const intro = "Hi " + name + ",";
  const body =
    kind === "connection_note"
      ? intro +
        " I’m " +
        x.sender +
        ". I’m interested in " +
        topic +
        ". Would you be open to connecting?"
      : kind === "followup"
        ? intro +
          "\n\nI wanted to follow up once about " +
          topic +
          ". Is there a next step you would recommend?\n\nThanks,\n" +
          x.sender
        : [
            intro,
            "I’m interested in " + topic + ".",
            proof,
            x.job
              ? "What would you recommend highlighting in an application?"
              : "Would you be open to sharing how you got started in this field?",
            "Thanks,\n" + x.sender,
          ]
            .filter(Boolean)
            .join("\n\n");
  return {
    subject:
      x.t.channel === "email"
        ? (kind === "followup" ? "Following up on " : "Question about ") + topic
        : null,
    body,
  };
}
