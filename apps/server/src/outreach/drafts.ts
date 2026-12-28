import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { draftInput, editInput, approval, revision } from "@hp/shared";
import { hash, now, one, save, type DB, type Row, Problem } from "../db.js";
import { context, template, check } from "./policy.js";
export function attachment(
  name: string | null | undefined,
  dir?: string,
  capture?: (bytes: Buffer) => void,
) {
  if (!name) return null;
  check(
    dir && /^[a-zA-Z0-9][a-zA-Z0-9 ._-]*\.pdf$/i.test(name),
    "Select a PDF in the configured attachment folder",
    422,
  );
  try {
    const path = join(resolve(dir), name),
      file = lstatSync(path);
    check(
      realpathSync(path) === path &&
        file.isFile() &&
        !file.isSymbolicLink() &&
        file.nlink === 1 &&
        file.size <= 5242880,
      "Invalid PDF or size",
    );
    const bytes = readFileSync(path);
    check(bytes.subarray(0, 5).toString() === "%PDF-", "Invalid PDF");
    capture?.(bytes);
    return JSON.stringify({
      name,
      size: file.size,
      digest: createHash("sha256").update(bytes).digest("hex"),
    });
  } catch {
    throw new Problem(422, "PDF missing, unsafe or over 5 MiB");
  }
}
export function audit(db: DB, id: string, type: string, payload: Row) {
  db.prepare(
    "INSERT INTO events(id,entity_type,entity_id,event_type,payload_json,actor,created_at) VALUES(?,'draft',?,?,?,'user',?)",
  ).run(randomUUID(), id, type, JSON.stringify(payload), now());
}
function snapshot(db: DB, d: Row) {
  db.prepare(
    "INSERT INTO draft_revisions SELECT id,revision,subject,body,evidence_json,context_hash,attachment_json,provider,prompt_version,updated_at FROM drafts WHERE id=?",
  ).run(d.id);
  return d;
}
export function generate(db: DB, input: unknown) {
  const b = draftInput.parse(input),
    x = context(db, b.threadId, b.kind, b.claimIds);
  return snapshot(
    db,
    save(db, "drafts", {
      thread_id: b.threadId,
      kind: b.kind,
      ...template(x, b.kind),
      provider: "template",
      prompt_version: "v1",
      context_hash: x.fingerprint,
      evidence_json: JSON.stringify(x.selected),
    }),
  );
}
export const clear = {
  approved_at: null,
  approved_hash: null,
  expires_at: null,
};
export function edit(db: DB, id: string, input: unknown, dir?: string) {
  const b = editInput.parse(input),
    d = one(db, "drafts", id);
  check(
    ["editable", "approved"].includes(d.status) &&
      d.revision === b.expectedRevision,
    "Revision changed. Reload to compare.",
  );
  const x = context(
    db,
    d.thread_id,
    d.kind,
    JSON.parse(d.evidence_json).map((a: Row) => a.id),
  );
  check(!b.attachment || x.t.channel === "email", "Email attachments only");
  let provider = "manual";
  if (b.suggestionId) {
    const request = db
      .prepare("SELECT * FROM ai_requests WHERE id=? AND state='done'")
      .get(b.suggestionId) as Row;
    check(
      request &&
        Date.now() - Date.parse(request.created_at) < 86400000 &&
        request.task === "draft_outreach",
      "Suggestion unavailable",
    );
    const result = JSON.parse(request.result_json);
    check(
      result.draftId === id &&
        result.revision === d.revision &&
        result.fingerprint === x.fingerprint &&
        result.body === b.body &&
        result.subject === b.subject,
      "Suggestion expired or changed",
    );
    provider = request.provider;
  }
  return snapshot(
    db,
    save(
      db,
      "drafts",
      {
        ...clear,
        revision: d.revision + 1,
        status: "editable",
        context_hash: x.fingerprint,
        subject: b.subject,
        body: b.body,
        attachment_json: attachment(b.attachment, dir),
        provider,
      },
      id,
    ),
  );
}
export function validate(
  db: DB,
  d: Row,
  dir?: string,
  capture?: (bytes: Buffer) => void,
) {
  const x = context(
    db,
    d.thread_id,
    d.kind,
    JSON.parse(d.evidence_json).map((a: Row) => a.id),
  );
  check(
    x.fingerprint === d.context_hash,
    "Context changed. Review and save a new revision.",
  );
  const email = x.t.channel === "email";
  check(
    x.recipient && (!email || x.c.email_verified_at),
    "Verify the recipient first",
    422,
  );
  check(
    email ? d.subject?.trim() && !/[\r\n]/.test(d.subject) : d.subject === null,
    "Check the email subject",
    422,
  );
  const max = d.kind === "connection_note" ? 300 : email ? 4000 : 1500;
  check(
    d.body.trim() &&
      d.body.length <= max &&
      !/(\{\{|\[.+?\]|<[^>]+>)/.test(d.body + (d.subject ?? "")),
    "Resolve placeholders or shorten the draft to " + max + " characters",
    422,
  );
  if (d.attachment_json)
    check(
      attachment(JSON.parse(d.attachment_json).name, dir, capture) ===
        d.attachment_json,
      "Attachment changed",
    );
  return hash(
    JSON.stringify([
      d.id,
      d.revision,
      x.t.channel,
      x.c.id,
      x.recipient,
      d.subject,
      d.body,
      d.attachment_json,
      x.fingerprint,
    ]),
  );
}
export function authorized(
  db: DB,
  d: Row,
  digest: string,
  dir?: string,
  capture?: (bytes: Buffer) => void,
) {
  check(
    d.status === "approved" &&
      d.expires_at > now() &&
      digest === d.approved_hash &&
      validate(db, d, dir, capture) === digest,
    "Approval expired or changed",
  );
}
export function action(
  db: DB,
  id: string,
  type: string,
  input: unknown,
  dir?: string,
) {
  const d = one(db, "drafts", id);
  const { expectedRevision, reason } = revision
    .extend({ reason: z.string().trim().min(1).max(300).optional() })
    .parse(input);
  if (type === "revoke")
    check(
      reason && d.status === "approved",
      "Provide a reason to revoke this approval",
      400,
    );
  check(
    d.revision === expectedRevision &&
      ["editable", "approved"].includes(d.status),
    "Reload current revision",
  );
  const approving = type === "approve";
  if (approving) check(d.status === "editable", "Already approved");
  const fields = approving
    ? {
        approved_hash: validate(db, d, dir),
        approved_at: now(),
        expires_at: new Date(Date.now() + 86400000).toISOString(),
      }
    : clear;
  audit(db, id, type, { revision: d.revision, reason });
  return save(
    db,
    "drafts",
    {
      ...fields,
      status: approving
        ? "approved"
        : type === "discard"
          ? "discarded"
          : "editable",
    },
    id,
  );
}
export function copy(
  db: DB,
  id: string,
  input: unknown,
  dir?: string,
  record = false,
) {
  const b = approval.parse(input),
    d = one(db, "drafts", id);
  check(b.expectedRevision === d.revision, "Revision changed");
  authorized(db, d, b.approvedHash, dir);
  if (record) {
    audit(db, id, "copied", { revision: d.revision });
    return { recorded: true };
  }
  return { body: d.body };
}
export function detail(db: DB, id: string, dir?: string) {
  const d = one(db, "drafts", id);
  const warnings: string[] = [];
  if (!JSON.parse(d.evidence_json).length)
    warnings.push("No verified achievement selected. Review generic wording.");
  let valid = true;
  try {
    if (d.status === "approved") authorized(db, d, d.approved_hash, dir);
    else if (d.status === "editable") validate(db, d, dir);
  } catch (e) {
    valid = false;
    warnings.push(e instanceof Problem ? e.message : "Check context");
  }
  return {
    ...d,
    valid,
    warnings,
    revisions: db
      .prepare(
        "SELECT * FROM draft_revisions WHERE draft_id=? ORDER BY revision DESC",
      )
      .all(id),
  };
}
