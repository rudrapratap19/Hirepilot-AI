import { z } from "zod";
import { one, save, type DB, type Row } from "./db.js";
import { check } from "./outreach/policy.js";
const iso = z.iso.datetime();
export function tasks(db: DB, query: unknown) {
  const f = z
    .strictObject({
      type: z.string().optional(),
      status: z.enum(["pending", "done", "cancelled"]).default("pending"),
      dueBefore: iso.optional(),
      campaignId: z.uuid().optional(),
      cursor: z.uuid().optional(),
      limit: z.coerce.number().int().min(1).max(100).default(50),
    })
    .parse(query);
  const cursor = f.cursor ? one(db, "tasks", f.cursor) : null;
  const items = db
    .prepare(
      `SELECT k.*, c.name, t.channel,j.title FROM tasks k LEFT JOIN threads t ON k.thread_id=t.id LEFT JOIN applications a ON a.id=k.application_id LEFT JOIN contacts c ON c.id=t.contact_id LEFT JOIN jobs j ON j.id=coalesce(a.job_id,t.job_id)
 WHERE k.status=@status AND (@type IS NULL OR k.type=@type) AND (@campaign IS NULL OR coalesce(t.campaign_id,a.campaign_id)=@campaign)
 AND k.due_at<=@until AND (k.due_at,k.id)>(@date,@id) ORDER BY k.due_at,k.id LIMIT @limit`,
    )
    .all({
      status: f.status,
      type: f.type ?? null,
      campaign: f.campaignId ?? null,
      until: f.dueBefore ?? "9999",
      date: cursor?.due_at ?? "",
      id: cursor?.id ?? "",
      limit: f.limit + 1,
    }) as Row[];
  const more = items.length > f.limit;
  if (more) items.pop();
  return { items, next: more ? items.at(-1)?.id : null };
}
export function changeTask(
  db: DB,
  id: string,
  input: unknown,
  snooze: boolean,
) {
  const t = one(db, "tasks", id),
    b = z
      .strictObject({ expectedVersion: z.int(), dueAt: iso.optional() })
      .parse(input);
  check(
    t.version === b.expectedVersion && t.status === "pending",
    "Task changed",
  );
  if (snooze)
    check(
      b.dueAt && Date.parse(b.dueAt) > Date.now(),
      "Choose a future time",
      400,
    );
  return save(
    db,
    "tasks",
    {
      version: t.version + 1,
      ...(snooze
        ? { due_at: new Date(b.dueAt!).toISOString() }
        : { status: "done" }),
    },
    id,
  );
}
export function interview(db: DB, id: string, input: unknown) {
  const b = z
    .strictObject({ at: iso, leadHours: z.int().min(1).max(168).default(24) })
    .parse(input);
  check(
    one(db, "applications", id).status === "interview" &&
      Date.parse(b.at) > Date.now(),
    "Select a future interview for an interview-stage application",
  );
  const key = id + ":interview";
  const old = db
    .prepare("SELECT * FROM tasks WHERE unique_key=?")
    .get(key) as Row;
  return save(
    db,
    "tasks",
    {
      type: "interview",
      scheduled_at: b.at,
      application_id: id,
      unique_key: key,
      status: "pending",
      version: (old?.version ?? 0) + 1,
      due_at: new Date(
        Math.max(Date.now(), Date.parse(b.at) - b.leadHours * 3600000),
      ).toISOString(),
    },
    old?.id,
  );
}
