import { randomUUID } from "node:crypto";
import { eventInput } from "@hp/shared";
import { now, one, save, type DB, type Row } from "../db.js";
import { allowedKind, available, check } from "./policy.js";
import { authorized } from "./drafts.js";
const day = 86400000;
const stop = ["declined", "suppressed", "closed", "replied"];
export function actions(t: Row) {
  if (stop.includes(t.status)) return [];
  const choices = ["declined", "opted_out", "closed"];
  if (t.channel === "linkedin" && ["invited", "new"].includes(t.status))
    choices.unshift("acceptance_confirmed");
  if (t.status === "new" && t.channel === "linkedin")
    choices.unshift("invitation_sent");
  if (t.status === "accepted" || (t.status === "new" && t.channel === "email"))
    choices.unshift("message_sent");
  if (t.status === "messaged" && !t.followup_count)
    choices.unshift("followup_sent");
  if (t.status !== "new") choices.unshift("reply_received");
  return choices;
}
export function timeline(db: DB, id: string) {
  return db
    .prepare(
      "SELECT * FROM events WHERE entity_type='thread' AND entity_id=? ORDER BY rowid",
    )
    .all(id) as Row[];
}
function task(db: DB, t: Row, type: string, due: string, trigger: string) {
  const key = trigger + ":" + type;
  const old = db
    .prepare("SELECT * FROM tasks WHERE unique_key=?")
    .get(key) as Row;
  if (!old)
    save(db, "tasks", { type, thread_id: t.id, due_at: due, unique_key: key });
  else if (old.status === "cancelled")
    save(db, "tasks", { version: old.version + 1, status: "pending" }, old.id);
}
export function cancel(db: DB, t: Row) {
  db.prepare(
    "UPDATE tasks SET status='cancelled',updated_at=?,version=version+1 WHERE thread_id=? AND status='pending' AND type IN ('followup','review','check_acceptance')",
  ).run(now(), t.id);
  db.prepare(
    "UPDATE drafts SET status='editable',approved_hash=NULL,approved_at=NULL,expires_at=NULL,updated_at=? WHERE thread_id=? AND status='approved'",
  ).run(now(), t.id);
  db.prepare(
    `UPDATE queue SET state='cancelled',updated_at=? WHERE kind='create_gmail_draft' AND state IN ('ready','retry') AND (json_extract(payload_json,'$.threadId')=? OR json_extract(payload_json,'$.draftId') IN (SELECT id FROM drafts WHERE thread_id=?))`,
  ).run(now(), t.id, t.id);
}
export function stopRelated(db: DB, id: string, scope: "contact" | "job") {
  const rows = db
    .prepare(
      "SELECT * FROM threads WHERE " +
        (scope === "contact" ? "contact_id" : "job_id") +
        "=?",
    )
    .all(id) as Row[];
  for (const t of rows) {
    cancel(db, t);
    if (scope === "contact" && !stop.includes(t.status))
      save(
        db,
        "threads",
        { status: "suppressed", version: t.version + 1 },
        t.id,
      );
  }
}
export function reconcile(db: DB, t: Row) {
  const active = timeline(db, t.id).filter(
    (e) => !e.corrected_by && e.event_type !== "status_corrected",
  );
  const last = active.at(-1);
  if (
    stop.includes(t.status) ||
    one(db, "contacts", t.contact_id).suppressed ||
    (t.job_id &&
      ["closed", "expired"].includes(one(db, "jobs", t.job_id).status))
  ) {
    cancel(db, t);
    return;
  }
  if (!last) {
    db.prepare(
      "UPDATE tasks SET status='cancelled',version=version+1,updated_at=? WHERE thread_id=? AND status='pending' AND type IN ('followup','review','check_acceptance')",
    ).run(now(), t.id);
    return;
  }
  const type = (
    {
      invitation_sent: "check_acceptance",
      acceptance_confirmed: "review",
      message_sent: "followup",
    } as Record<string, string>
  )[last.event_type];
  db.prepare(
    "UPDATE tasks SET status='cancelled',version=version+1,updated_at=? WHERE thread_id=? AND status='pending' AND type IN ('review','check_acceptance','followup') AND unique_key<>?",
  ).run(now(), t.id, last.id + ":" + type);
  if (type)
    task(
      db,
      t,
      type,
      new Date(
        Date.parse(last.observed_at ?? last.created_at) +
          (type === "review" ? 0 : 7 * day),
      ).toISOString(),
      last.id,
    );
}
export function event(
  db: DB,
  id: string,
  input: unknown,
  key: string,
  dir?: string,
) {
  const b = eventInput.parse(input),
    t = one(db, "threads", id),
    type = b.eventType;
  check(b.expectedVersion === t.version, "Conversation changed. Refresh.");
  check(
    Date.parse(b.observedAt) <= Date.now(),
    "Use the actual time, not a future date",
    400,
  );
  const eid = randomUUID(),
    sent = ["invitation_sent", "message_sent", "followup_sent"].includes(type);
  const before = {
    status: t.status,
    followup_count: t.followup_count,
    last_contact_at: t.last_contact_at,
  };
  let next: Row = { ...before };
  const last = timeline(db, id)
    .filter((e) => !e.corrected_by && e.event_type !== "status_corrected")
    .at(-1);
  if (type === "status_corrected") {
    check(
      !b.draftId && !b.approvedHash,
      "Correction cannot reference a different draft",
    );
    check(
      last &&
        b.note &&
        !["declined", "opted_out"].includes(last.event_type) &&
        !one(db, "contacts", t.contact_id).suppressed,
      "Give a reason. Stop decisions cannot be undone.",
    );
    const payload = JSON.parse(last.payload_json);
    check(payload.before, "No restorable state");
    next = payload.before;
    db.prepare("UPDATE events SET corrected_by=? WHERE id=?").run(eid, last.id);
    if (payload.draftId)
      save(
        db,
        "drafts",
        {
          status: one(db, "drafts", payload.draftId).gmail_draft_id
            ? "gmail_created"
            : "editable",
          approved_hash: one(db, "drafts", payload.draftId).gmail_draft_id
            ? one(db, "drafts", payload.draftId).approved_hash
            : null,
          approved_at: null,
          expires_at: null,
        },
        payload.draftId,
      );
  } else {
    check(actions(t).includes(type), "Invalid channel or stage");
    if (last)
      check(
        Date.parse(b.observedAt) >=
          Date.parse(last.observed_at ?? last.created_at),
        "Correct the last event first",
      );
    if (sent) {
      available(db, t);
      if (b.draftId) {
        const d = one(db, "drafts", b.draftId);
        check(
          d.thread_id === id && d.kind === allowedKind(t) && b.approvedHash,
          "Wrong draft",
        );
        if (d.status === "gmail_created") {
          check(
            t.channel === "email" &&
              d.gmail_draft_id &&
              d.approved_hash === b.approvedHash &&
              b.note,
            "Confirm what was sent in Gmail",
          );
        } else authorized(db, d, b.approvedHash, dir);
        save(db, "drafts", { status: "sent_confirmed" }, d.id);
      } else check(b.note, "Describe the external message you sent", 400);
      next.last_contact_at = b.observedAt;
    } else check(!b.draftId, "Draft only valid on a send");
    next.status = (
      {
        invitation_sent: "invited",
        acceptance_confirmed: "accepted",
        message_sent: "messaged",
        followup_sent: "messaged",
        reply_received: "replied",
        declined: "declined",
        opted_out: "suppressed",
        closed: "closed",
      } as Record<string, string>
    )[type];
    if (type === "followup_sent") next.followup_count = 1;
  }
  db.prepare(
    "INSERT INTO events(id,entity_type,entity_id,event_type,payload_json,actor,idempotency_key,created_at,observed_at) VALUES(?,'thread',?,?,?,'user',?,?,?)",
  ).run(
    eid,
    id,
    type,
    JSON.stringify({
      before,
      note: b.note,
      draftId: b.draftId,
      corrects: type === "status_corrected" ? last?.id : undefined,
    }),
    key,
    now(),
    b.observedAt,
  );
  const updated = save(db, "threads", { ...next, version: t.version + 1 }, id);
  if (["declined", "opted_out"].includes(type)) {
    save(db, "contacts", { suppressed: 1 }, t.contact_id);
    stopRelated(db, t.contact_id, "contact");
  }
  if (type === "status_corrected" && last?.event_type === "followup_sent") {
    db.prepare(
      "UPDATE tasks SET status='pending',version=version+1,updated_at=? WHERE thread_id=? AND type='followup' AND status='done' AND unique_key=(SELECT id||':followup' FROM events WHERE entity_id=? AND event_type='message_sent' AND corrected_by IS NULL ORDER BY rowid DESC LIMIT 1)",
    ).run(now(), id, id);
  }
  if (type === "followup_sent")
    db.prepare(
      "UPDATE tasks SET status='done',updated_at=?,version=version+1 WHERE thread_id=? AND type='followup' AND status='pending'",
    ).run(now(), id);
  reconcile(db, updated);
  return updated;
}
