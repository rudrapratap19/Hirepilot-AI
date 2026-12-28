import MailComposer from "nodemailer/lib/mail-composer/index.js";
import { type DB, type Row, one, save, now, hash } from "../db.js";
import { authorized, audit } from "../outreach/drafts.js";
import { check } from "../outreach/policy.js";
import type { GoogleAccess } from "./oauth.js";
export function review(
  db: DB,
  p: Row,
  dir?: string,
  capture?: (bytes: Buffer) => void,
) {
  const d = one(db, "drafts", p.draftId);
  const t = one(db, "threads", d.thread_id);
  check(
    d.revision === p.expectedRevision &&
      t.channel === "email" &&
      !d.gmail_draft_id,
    "Review the current email revision",
  );
  authorized(db, d, p.approvedHash, dir, capture);
  const c = one(db, "contacts", t.contact_id);
  check(
    c.email_verified_at &&
      c.email_normalized &&
      !/[\s,;<>]/.test(c.email_normalized),
    "Invalid recipient",
  );
  return { d, address: c.email_normalized };
}
export async function gmail(
  db: DB,
  access: GoogleAccess,
  account: string,
  p: Row,
  guard: () => void,
  dir?: string,
) {
  let pdf: Buffer | undefined;
  const { d, address } = review(db, p, dir, (b) => {
    pdf = b;
  });
  const messageId =
    "<" +
    hash(JSON.stringify([account, d.id, d.revision, d.approved_hash])) +
    "@hirepilot.invalid>";
  const bytes = await new MailComposer({
    to: [{ name: "", address }],
    subject: d.subject,
    text: d.body,
    messageId,
    disableFileAccess: true,
    disableUrlAccess: true,
    attachments: pdf
      ? [
          {
            content: pdf,
            filename: JSON.parse(d.attachment_json).name,
            contentType: "application/pdf",
          },
        ]
      : [],
  })
    .compile()
    .build();
  const result = await access.request(
    "gmail",
    account,
    "drafts",
    { message: { raw: bytes.toString("base64url") } },
    () => {
      review(db, p, dir);
      guard();
    },
  );
  check(typeof result.id === "string" && result.id, "Gmail returned no ID");
  const receipt = {
    draftId: result.id,
    messageId: result.message?.id ?? null,
    rfcId: messageId,
  };
  return {
    receipt,
    commit: () => {
      const latest = one(db, "drafts", p.draftId);
      db.prepare(
        "INSERT OR REPLACE INTO remote_refs VALUES('draft',?,'gmail',?,?,?)",
      ).run(d.id, result.id, p.approvedHash, now());
      if (
        latest.revision === p.expectedRevision &&
        latest.status === "approved" &&
        latest.approved_hash === p.approvedHash
      )
        save(
          db,
          "drafts",
          { gmail_draft_id: result.id, status: "gmail_created" },
          d.id,
        );
      audit(db, d.id, "gmail_created", {
        revision: p.expectedRevision,
        ...receipt,
      });
    },
  };
}
