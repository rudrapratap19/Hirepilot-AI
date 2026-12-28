import { z } from "zod";
const label = z.string().trim().normalize().min(1).max(300);
const optional = label.nullish();
const year = z.int().min(1950).max(2100);
const amount = z.int().nonnegative();
export const version = z.int().nonnegative();
export const profileSchema = z.strictObject({
  displayName: label,
  degree: optional,
  institution: optional,
  graduationYear: year.nullish(),
  graduationMonth: z.int().min(1).max(12).nullish(),
  educationEvidence: optional,
  experienceMonths: z.int().min(0).max(1200).nullish(),
  experienceEvidence: optional,
  location: optional,
  relocation: z.boolean().default(false),
  workPreferences: optional,
  internAvailability: optional,
  fullTimeStart: z.iso.date().nullish(),
  portfolio: z.httpUrl().max(2048).nullish(),
  intern: amount.default(2000000),
  fulltime: amount.default(80000000),
});
export const tags = z
  .array(label.toLowerCase())
  .max(80)
  .transform((v) => [...new Set(v)].sort());
export const claimSchema = z.strictObject({
  claimText: label,
  evidenceRef: label,
  tags,
  kind: z.enum(["general", "education", "employment", "project", "skill"]),
  verified: z.boolean(),
});
export type Profile = z.infer<typeof profileSchema>;
export type Claim = z.infer<typeof claimSchema> & { id: string };
