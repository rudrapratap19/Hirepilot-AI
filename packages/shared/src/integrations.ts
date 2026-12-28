import { z } from "zod";
export const features = z.enum(["gmail", "sheets"]);
export const connectGoogle = z.strictObject({
  features: z.array(features).min(1).max(2),
});
export const deleteScope = z.strictObject({
  scope: z.enum(["contact", "job", "application"]),
  id: z.uuid(),
});
export const confirmDelete = deleteScope.extend({
  token: z.uuid(),
  confirm: z.literal(true),
});
export type Feature = z.infer<typeof features>;
