import { z } from "zod";
const id = z.uuid(),
  version = z.int().positive();
export const threadInput = z.strictObject({
  contactId: id,
  campaignId: id,
  channel: z.enum(["linkedin", "email"]),
  jobId: id.nullish(),
  reviewedHistory: z.string().optional(),
});
export const kind = z.enum([
  "connection_note",
  "intro",
  "application",
  "followup",
]);
export const draftInput = z.strictObject({
  threadId: id,
  kind,
  claimIds: z.array(id).max(2).optional(),
});
export const editInput = z.strictObject({
  expectedRevision: version,
  subject: z.string().max(200).nullable(),
  body: z.string().max(5000),
  attachment: z.string().max(120).nullish(),
  suggestionId: id.optional(),
});
export const revision = z.strictObject({ expectedRevision: version });
export const approval = revision.extend({
  approvedHash: z.string().length(64),
});
export const eventInput = z.strictObject({
  eventType: z.enum([
    "invitation_sent",
    "acceptance_confirmed",
    "message_sent",
    "followup_sent",
    "reply_received",
    "declined",
    "opted_out",
    "closed",
    "status_corrected",
  ]),
  expectedVersion: version,
  observedAt: z.iso.datetime(),
  draftId: id.optional(),
  approvedHash: z.string().optional(),
  note: z.string().trim().min(1).max(500).optional(),
});
export const aiInput = z.strictObject({
  task: z.enum(["extract_job", "map_evidence", "draft_outreach"]),
  jobId: id.optional(),
  campaignId: id.optional(),
  draftId: id.optional(),
  consentHash: z.string().optional(),
});
export const aiOptions = z.strictObject({
  provider: z.enum(["template", "ollama", "gemini"]),
  model: z
    .string()
    .trim()
    .max(100)
    .regex(/^[\w.:/-]*$/),
  cloud: z.boolean(),
  limit: z.int().min(0).max(100),
  timeout: z.int().min(1000).max(60000).default(30000),
});
