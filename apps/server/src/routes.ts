import { integrations } from "./google/routes.js";
import type { GoogleAccess } from "./google/oauth.js";
import type { Express, Request } from "express";
import { z } from "zod";
import { text } from "@hp/shared";
import { type DB, type Row, one } from "./db.js";
import {
  context,
  createThread,
  history,
  allowedKind,
  check,
} from "./outreach/policy.js";
import { generate, edit, detail, copy, action } from "./outreach/drafts.js";
import { event, timeline, actions } from "./outreach/events.js";
import { tasks, changeTask, interview } from "./tasks.js";
import { setting, getSetting, cancelWork } from "./queue.js";
import { aiService, configure, options, usage, preview } from "./ai/service.js";
import { provider, models, type Provider } from "./ai/provider.js";
export type Runtime = {
  google?: GoogleAccess;
  dir?: string;
  attachments?: string;
  allowCloud?: boolean;
  generate?: Provider;
};
type Post = (
  path: string,
  fn: (body: any, session: string, req: Request) => Row,
) => void;
const base = "/api/v1";
const id = (r: Request) => z.uuid().parse(r.params.id);
export function routes(app: Express, db: DB, post: Post, runtime: Runtime) {
  const dir = runtime.attachments;
  integrations(app, db, runtime.google, dir);
  app.get(base + "/threads", (req, res) => {
    if (req.query.contactId)
      return void res.json(history(db, z.uuid().parse(req.query.contactId)));
    res.json({
      items: db
        .prepare(
          "SELECT t.*,c.name,j.title FROM threads t JOIN contacts c ON t.contact_id=c.id LEFT JOIN jobs j ON j.id=t.job_id ORDER BY t.updated_at DESC",
        )
        .all(),
    });
  });
  post("/threads", (b) => createThread(db, b));
  app.get(base + "/threads/:id", (req, res) => {
    const t = one(db, "threads", id(req)),
      contact = one(db, "contacts", t.contact_id);
    const kind = allowedKind(t);
    let evidence: Row[] = [],
      warning = "";
    if (kind)
      try {
        evidence = context(db, t.id, kind).relevant;
      } catch (e) {
        warning = e instanceof Error ? e.message : "Review source records";
      }
    res.json({
      ...t,
      contact,
      evidence,
      warning,
      job: t.job_id ? one(db, "jobs", t.job_id) : null,
      campaign: one(db, "campaigns", t.campaign_id).name,
      events: timeline(db, t.id),
      actions: actions(t),
      kind: allowedKind(t),
    });
  });
  post("/threads/:id/events", (b, _, r) =>
    event(db, id(r), b, text.parse(r.get("Idempotency-Key")), dir),
  );
  app.get(base + "/drafts", (req, res) => {
    const f = z
      .strictObject({
        threadId: z.uuid().optional(),
        campaignId: z.uuid().optional(),
        status: text.optional(),
        cursor: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(req.query);
    const items = db
      .prepare(
        `SELECT d.id,d.thread_id,d.revision,d.status,d.kind,d.updated_at,c.name,t.channel FROM drafts d JOIN threads t ON t.id=d.thread_id JOIN contacts c ON c.id=t.contact_id
 WHERE (@thread IS NULL OR d.thread_id=@thread) AND (@campaign IS NULL OR t.campaign_id=@campaign) AND (@status IS NULL OR d.status=@status) AND d.id>@cursor ORDER BY d.id LIMIT @limit`,
      )
      .all({
        thread: f.threadId ?? null,
        campaign: f.campaignId ?? null,
        status: f.status ?? null,
        cursor: f.cursor ?? "",
        limit: f.limit + 1,
      }) as Row[];
    const more = items.length > f.limit;
    if (more) items.pop();
    res.json({ items, next: more ? items.at(-1)?.id : null });
  });
  post("/drafts", (b) => generate(db, b));
  app.get(base + "/drafts/:id", (r, res) => res.json(detail(db, id(r), dir)));
  app.patch(base + "/drafts/:id", (r, res) =>
    res.json(db.transaction(() => edit(db, id(r), r.body, dir)).immediate()),
  );
  for (const type of ["approve", "revoke", "discard"])
    post("/drafts/:id/" + type, (b, _, r) => action(db, id(r), type, b, dir));
  app.post(base + "/drafts/:id/validate-copy", (r, res) =>
    res.json(copy(db, id(r), r.body, dir)),
  );
  post("/drafts/:id/copy-audit", (b, _, r) => copy(db, id(r), b, dir, true));
  app.get(base + "/tasks", (r, res) => res.json(tasks(db, r.query)));
  for (const type of ["complete", "snooze"])
    post("/tasks/:id/" + type, (b, _, r) =>
      changeTask(db, id(r), b, type === "snooze"),
    );
  post("/applications/:id/interview", (b, _, r) => interview(db, id(r), b));
  app.get(base + "/queue/:id", (r, res) => {
    const q = one(db, "queue", id(r));
    res.json({
      state: q.state,
      error: q.last_error_code,
      attempts: q.attempts,
      next: q.next_run_at,
    });
  });
  post("/queue/:id/cancel", (_b, _, r) => cancelWork(db, id(r)));
  post("/queue/control", (b) => {
    const { paused } = z.strictObject({ paused: z.boolean() }).parse(b);
    setting(db, "paused", paused);
    return { paused };
  });
  app.get(base + "/recovery", (_, res) =>
    res.json({
      paused: getSetting(db, "paused", false),
      work: db
        .prepare(
          "SELECT id,kind,operation,state,last_error_code,created_at FROM queue WHERE state<>'done' AND (state<>'cancelled' OR last_error_code IS NOT 'confirmed_absent')",
        )
        .all(),
      backup: getSetting(db, "lastBackup"),
      error: getSetting(db, "backupError"),
    }),
  );
  if (runtime.allowCloud === false && options(db).cloud)
    configure(db, {
      ...options(db),
      provider: "template",
      cloud: false,
      limit: 0,
    });
  const ai = aiService(db, runtime.generate ?? provider(runtime.dir));
  app.locals.stopAI = ai.abort;
  app.get(base + "/ai/status", (_, res) =>
    res.json({
      options: options(db),
      calls: usage(db),
      allowCloud: runtime.allowCloud !== false,
    }),
  );
  app.get(base + "/ai/models", async (_, res) =>
    res.json({ items: await models() }),
  );
  app.patch(base + "/ai/settings", (r, res) => {
    check(
      runtime.allowCloud !== false || r.body?.provider !== "gemini",
      "Enable AI_CLOUD_ENABLED in the local server configuration first",
      403,
    );
    const cfg = db.transaction(() => configure(db, r.body)).immediate();
    ai.abort();
    res.json(cfg);
  });
  app.post(base + "/ai/preview", (r, res) => res.json(preview(db, r.body)));
  app.post(base + "/ai/requests", (r, res) =>
    res
      .status(202)
      .json(ai.start(r.body, text.parse(r.get("Idempotency-Key")))),
  );
  app.get(base + "/ai/requests/:id", (r, res) => res.json(ai.read(id(r))));
  post("/ai/clear", () => {
    check(
      !db.prepare("SELECT 1 FROM ai_requests WHERE state='pending'").get(),
      "Wait for pending requests",
    );
    db.exec("DELETE FROM ai_requests");
    return { cleared: true };
  });
}
