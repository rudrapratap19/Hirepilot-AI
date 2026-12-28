export * from "./profile.js";
export * from "./campaigns.js";
export * from "./matching.js";
import { requirements } from "./matching.js";
import { z } from "zod";
export const health = z.strictObject({ ready: z.boolean() });
export const text = z.string().trim().normalize().min(1).max(300);
const url = z
  .httpUrl()
  .max(2048)
  .refine((v) => {
    const u = new URL(v);
    return !u.username && !u.password;
  }, "Remove URL credentials");
const jobUrl = url.transform((v) => {
  const u = new URL(v);
  for (const k of [...u.searchParams.keys()])
    if (/^utm_/i.test(k)) u.searchParams.delete(k);
  return u.href;
});
const profile = url.transform((v, ctx) => {
  const u = new URL(v);
  if (
    !/^(www\.)?linkedin\.com$/.test(u.hostname) ||
    !/^\/in\/[\w%-]+\/?$/.test(u.pathname) ||
    u.port
  ) {
    ctx.addIssue({
      code: "custom",
      message: "Use a LinkedIn /in/ profile URL",
    });
    return z.NEVER;
  }
  return "https://www.linkedin.com" + u.pathname.replace(/\/$/, "");
});
export const domain = text
  .toLowerCase()
  .regex(/^([a-z0-9]+(-[a-z0-9]+)*\.)+[a-z]{2,}$/);
const confirmSimilar = z.boolean().optional();
export const company = z.strictObject({
  name: text,
  domain: domain.nullish(),
  website_url: url.nullish(),
  industry: text.nullish(),
  notes: text.nullish(),
  source_url: url.nullish(),
  confirmSimilar,
});
const instant = z.iso.datetime();
export const status = z.enum(["unverified", "open", "closed", "expired"]);
export const employment = z.enum(["intern", "fulltime", "contract", "unknown"]);
export const job = z.strictObject({
  company_id: z.uuid(),
  title: text,
  source_url: jobUrl,
  source_kind: z.enum(["manual", "official", "permitted_feed", "referral"]),
  external_id: text.nullish(),
  requirements: requirements.optional(),
  jd_text: z.string().max(16000).optional(),
  location: text.nullish(),
  work_mode: z.enum(["remote", "hybrid", "onsite", "unknown"]).nullish(),
  employment_type: employment,
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullish(),
  pay_min_minor: z.int().nonnegative().nullish(),
  pay_max_minor: z.int().nonnegative().nullish(),
  pay_period: z.enum(["month", "year", "hour", "unknown"]).nullish(),
  posted_at: instant.nullish(),
  status: status.optional(),
});
export function minor(s: string) {
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(s))
    throw Error("Enter a non-negative amount with up to two decimals");
  const [whole, frac = ""] = s.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}
export const contact = z.strictObject({
  company_id: z.uuid().nullish(),
  name: text,
  role: text.nullish(),
  linkedin_url: profile.nullish(),
  email_normalized: text
    .pipe(z.email())
    .transform((v) => v.replace(/@.+$/, (s) => s.toLowerCase()))
    .nullish(),
  source_url: url.nullish(),
  evidence_note: text.nullish(),
  verified: z.boolean().optional(),
  suppressed: z.boolean().optional(),
  confirmSimilar,
});
export const transitions: Record<string, string[]> = {
  saved: ["shortlisted", "closed", "withdrawn"],
  shortlisted: ["applied", "withdrawn", "closed", "rejected"],
  applied: ["screening", "rejected", "withdrawn", "closed"],
  screening: ["interview", "rejected", "withdrawn", "closed"],
  interview: ["offer", "rejected", "withdrawn", "closed"],
  offer: [],
  withdrawn: [],
  closed: [],
  rejected: [],
};
export const application = z.strictObject({
  jobId: z.uuid(),
  campaignId: z.uuid(),
});
export const change = z.strictObject({
  status: text,
  expectedVersion: z.int().positive(),
  appliedAt: instant.optional(),
});
export * from "./outreach.js";
export * from "./integrations.js";
