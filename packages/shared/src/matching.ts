import { z } from "zod";
import { tags } from "./profile.js";
const check = z
  .enum(["unknown", "met", "excluded", "unrestricted"])
  .default("unknown");
export const requirements = z.strictObject({
  required: tags.default([]),
  preferred: tags.default([]),
  domains: tags.default([]),
  years: z.array(z.int().min(1950).max(2100)).max(100).default([]),
  months: z.int().min(0).max(1200).nullish(),
  seniority: check,
  authorization: check,
  india: check,
  location: check,
  reviewed: z.boolean().default(false),
  note: z.string().max(500).default(""),
});
export type Requirements = z.infer<typeof requirements>;
export function suggest(text: string, terms: string[]) {
  const sorted = [...new Set(terms)].sort((a, b) => b.length - a.length);
  let remaining = text.normalize().toLowerCase();
  return sorted.filter((term) => {
    const pattern = new RegExp(
      "(?<![a-z0-9+#])" +
        term.toLowerCase().replace(/[.*+?^$\\{}()|[\]\\]/g, "\\$&") +
        "(?![a-z0-9+#])",
      "g",
    );
    const found = pattern.test(remaining);
    if (found) remaining = remaining.replace(pattern, " ");
    return found;
  });
}
