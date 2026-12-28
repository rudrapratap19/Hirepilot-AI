import type { Express, Request } from "express";
import { z } from "zod";
import { approval, connectGoogle, text } from "@hp/shared";
import { type DB, type Row, save, hash, now, one, Problem } from "../db.js";
import { check } from "../outreach/policy.js";
import { setting, getSetting, type Handler } from "../queue.js";
import { oauth, type GoogleAccess } from "./oauth.js";
import { review, gmail } from "./gmail.js";
import { sheets, sheetStatus, bookKey } from "./sheets.js";
import { privacy } from "../exports/privacy.js";
import { csv } from "../exports/projection.js";
const base = "/api/v1";
export function integrations(
  app: Express,
  db: DB,
  access: GoogleAccess = oauth(),
  dir?: string,
) {
  const g = base + "/integrations/google";
  app.get(g + "/status", (_, res) => res.json(access.status()));
  app.post(g + "/connect", async (req, res) => {
    const { features } = connectGoogle.parse(req.body);
    res.status(202).json(await access.connect(features));
  });
  app.get(g + "/connect/:id", (req, res) =>
    res.json(access.attempt(z.uuid().parse(req.params.id))),
  );
  app.post(g + "/disconnect", async (_, res) => {
    db.prepare(
      "UPDATE queue SET state='cancelled',last_error_code='disconnected',updated_at=? WHERE state IN ('ready','retry') AND account IS NOT NULL",
    ).run(now());
    res.json({ revoked: await access.disconnect() });
  });
  for (const tab of ["Applications", "Outreach"] as const)
    app.get(base + "/exports/" + tab.toLowerCase() + ".csv", (_, res) => {
      res
        .attachment("HirePilot-" + tab + ".csv")
        .type("text/csv")
        .send(csv(db, tab));
    });
  const deletion = privacy(db);
  app.post(base + "/privacy/delete/preview", (r, res) =>
    res.json(deletion.preview(r.body)),
  );
  app.post(base + "/privacy/delete", (r, res) =>
    res.json(db.transaction(() => deletion.remove(r.body)).immediate()),
  );
  const sheet = base + "/integrations/sheets";
  app.get(sheet + "/status", (_, res) =>
    res.json(sheetStatus(db, access.status().account)),
  );
  function enqueue(req: Request, operation: string, p: Row) {
    const { account, connected } = access.status();
    const email = operation === "gmail";
    check(
      account && connected.includes(email ? "gmail" : "sheets"),
      "Connect Google first",
      422,
    );
    const key = text.parse(req.get("Idempotency-Key"));
    const digest = hash(JSON.stringify([operation, account, p]));
    const prior = db
      .prepare("SELECT * FROM idempotency WHERE key=?")
      .get(key) as Row;
    if (prior) {
      check(prior.request_hash === digest, "Key already used");
      return JSON.parse(prior.response_json);
    }
    const dedupe = hash(
      JSON.stringify([digest, operation === "sync" ? key : ""]),
    );
    const existing = db
      .prepare("SELECT id FROM queue WHERE dedupe_key=?")
      .get(dedupe) as Row;
    if (existing) return { id: existing.id };
    check(!getSetting(db, "paused", false), "Resume integrations first");
    if (email) {
      review(db, p, dir);
      check(
        !db
          .prepare(
            "SELECT 1 FROM queue WHERE kind='create_gmail_draft' AND json_extract(payload_json,'$.draftId')=? AND state IN ('running','ready','uncertain','retry','done')",
          )
          .get(p.draftId),
        "Review the previous Gmail operation",
      );
    } else {
      const book = getSetting(db, bookKey(account));
      check(
        operation === "initialize" ? !book : book,
        "Check workbook connection",
      );
      check(
        !db
          .prepare(
            "SELECT 1 FROM queue WHERE account=? AND kind='sheet_sync' AND state IN ('running','ready','uncertain','retry')",
          )
          .get(account),
        "Review existing Sheets operation",
      );
    }
    const q = save(db, "queue", {
      kind: email ? "create_gmail_draft" : "sheet_sync",
      operation,
      account,
      dedupe_key: dedupe,
      payload_json: JSON.stringify(p),
      next_run_at: now(),
    });
    const receipt = { id: q.id };
    db.prepare("INSERT INTO idempotency VALUES(?,?,?,?,?)").run(
      key,
      digest,
      202,
      JSON.stringify(receipt),
      now(),
    );
    return receipt;
  }
  app.post(base + "/drafts/:id/gmail", (req, res) => {
    const p = {
      draftId: z.uuid().parse(req.params.id),
      ...approval.parse(req.body),
    };
    res
      .status(202)
      .json(db.transaction(() => enqueue(req, "gmail", p)).immediate());
  });
  for (const op of ["initialize", "sync"])
    app.post(sheet + "/" + op, (req, res) => {
      z.strictObject({}).parse(req.body);
      res
        .status(202)
        .json(db.transaction(() => enqueue(req, op, {})).immediate());
    });
  app.get(base + "/drafts/:id/operation", (r, res) => {
    const id = z.uuid().parse(r.params.id);
    const q = db
      .prepare(
        "SELECT id,state,last_error_code FROM queue WHERE kind='create_gmail_draft' AND json_extract(payload_json,'$.draftId')=? ORDER BY rowid DESC LIMIT 1",
      )
      .get(id);
    res.json({
      operation: q ?? null,
      connected: access.status().connected.includes("gmail"),
    });
  });
  app.post(base + "/queue/:id/reconcile", (r, res) => {
    const id = z.uuid().parse(r.params.id);
    const b = z
      .strictObject({
        decision: z.enum(["absent", "exists"]),
        bookId: z
          .string()
          .regex(/^[\w-]+$/)
          .optional(),
      })
      .parse(r.body);
    res.json(
      db
        .transaction(() => {
          const q = one(db, "queue", id);
          check(
            q.account === access.status().account &&
              ["uncertain", "failed", "cancelled"].includes(q.state),
            "Review account and operation",
          );
          check(
            !q.result_json || b.decision === "exists",
            "Recorded remote result requires review",
          );
          if (b.decision === "exists") {
            if (q.operation === "initialize") {
              check(
                b.bookId && !getSetting(db, bookKey(q.account)),
                "Verify workbook ID",
              );
              setting(db, bookKey(q.account), {
                id: b.bookId,
                version: 1,
                created: now(),
              });
            }
            save(
              db,
              "queue",
              { state: "done", last_error_code: "confirmed_externally" },
              id,
            );
          } else {
            save(
              db,
              "queue",
              {
                state: "cancelled",
                dedupe_key: "reviewed-" + id,
                last_error_code: "confirmed_absent",
              },
              id,
            );
          }
          return { reviewed: true };
        })
        .immediate(),
    );
  });
  const handle: Handler = async (p, q) => {
    let dispatched = false;
    const init = q.operation === "initialize",
      mail = q.operation === "gmail";
    const guard = () => {
      const current = access.status();
      check(
        current.account === q.account &&
          current.connected.includes(mail ? "gmail" : "sheets") &&
          !getSetting(db, "paused", false),
        "Connection changed",
      );
      const ok = db
        .prepare(
          "UPDATE queue SET dispatched_at=?,lease_until=? WHERE id=? AND state='running' AND owner=? AND lease_until>?",
        )
        .run(
          now(),
          new Date(Date.now() + 60000).toISOString(),
          q.id,
          q.owner,
          now(),
        );
      check(ok.changes, "Lease lost");
      dispatched = true;
    };
    try {
      check(q.account && q.operation, "Review legacy operation");
      const result = mail
        ? await gmail(db, access, q.account, p, guard, dir)
        : await sheets(db, access, q.account, init, guard);
      return { status: "done", ...result };
    } catch (e) {
      const code = e instanceof Problem ? e.status : 0;
      const uncertain =
        (mail || init) &&
        dispatched &&
        (!code || code >= 500 || code === 408 || code === 409);
      const retry = !mail && !init && (code === 429 || code >= 500 || !code);
      return {
        status: uncertain ? "uncertain" : retry ? "retry" : "failed",
        error: uncertain
          ? "inspect_remote"
          : code === 401 || code === 403
            ? "reconnect"
            : code === 404
              ? "missing_resource"
              : code === 409 || code === 422
                ? "review_inputs"
                : "provider_unavailable",
        retryAfterMs: (e as Row)?.retryAfterMs,
      };
    }
  };
  app.locals.handlers = { create_gmail_draft: handle, sheet_sync: handle };
}
