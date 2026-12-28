import { parse } from "csv-parse/sync";
import { contact, domain } from "@hp/shared";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { hash, Problem, type DB, type Row } from "./db.js";
import { checkContact, write } from "./records.js";
const headers = [
  "name",
  "company_domain",
  "role",
  "email",
  "linkedin_url",
  "source_url",
];
const selection = z.strictObject({
  token: z.uuid(),
  rows: z.array(z.int().positive()).min(1).max(500),
});
export function imports(db: DB) {
  const cache = new Map<
    string,
    {
      expires: number;
      session: string;
      digest: string;
      valid: Map<number, Row>;
      total: number;
    }
  >();
  return {
    preview(csv: string, session: string) {
      let lines: string[][];
      try {
        lines = parse(csv, {
          bom: true,
          skip_empty_lines: true,
          trim: true,
          to: 502,
        });
      } catch {
        throw new Problem(400, "Malformed CSV");
      }
      const fields = lines.shift() ?? [];
      if (
        !fields.includes("name") ||
        new Set(fields).size !== fields.length ||
        fields.some((f) => !headers.includes(f))
      )
        throw new Problem(400, "Use supported CSV headers including name");
      if (!lines.length || lines.length > 500)
        throw new Problem(400, "Choose 1–500 contacts");
      const valid = new Map<number, Row>();
      const identities = new Set<string>(),
        names = new Set<string>();
      const rows = lines.map((line, i) => {
        const row = i + 1;
        const data = Object.fromEntries(
          fields.map((f, n) => [f, line[n] || undefined]),
        );
        const label = {
          row,
          name: data.name,
          email: data.email,
          role: data.role,
          company: data.company_domain,
          profile: data.linkedin_url,
        };
        try {
          let company_id;
          if (data.company_domain) {
            const company = db
              .prepare("SELECT id FROM companies WHERE domain=?")
              .get(domain.parse(data.company_domain)) as Row;
            if (!company) throw new Problem(400, "Unknown company");
            company_id = company.id;
          }
          const c = contact.parse(
            JSON.parse(
              JSON.stringify({
                company_id,
                name: data.name,
                role: data.role,
                email_normalized: data.email,
                linkedin_url: data.linkedin_url,
                source_url: data.source_url,
              }),
            ),
          );
          checkContact(db, c);
          const keys = [c.email_normalized, c.linkedin_url].filter(
            Boolean,
          ) as string[];
          if (keys.some((k) => identities.has(k)))
            throw new Problem(409, "Duplicate in file");
          const name = JSON.stringify([
            company_id,
            c.name.toLowerCase().replace(/\s+/g, " "),
          ]);
          if (names.has(name))
            throw new Problem(409, "Similar contact in file");
          keys.forEach((k) => identities.add(k));
          names.add(name);
          valid.set(row, c);
          return { ...label, status: "valid", selectable: true };
        } catch (e) {
          const reason =
            e instanceof Problem ? e.message : "Check contact fields";
          return {
            ...label,
            status:
              e instanceof Problem && e.status === 409
                ? reason.startsWith("Similar")
                  ? "review"
                  : "duplicate"
                : "invalid",
            reason,
            selectable: false,
          };
        }
      });
      for (const [key, item] of cache)
        if (item.expires < Date.now()) cache.delete(key);
      if (cache.size >= 10) cache.delete(cache.keys().next().value!);
      const token = randomUUID();
      cache.set(token, {
        session,
        expires: Date.now() + 600000,
        digest: hash(csv),
        valid,
        total: rows.length,
      });
      return { token, rows };
    },
    commit(input: unknown, session: string) {
      const { token, rows } = selection.parse(input);
      const p = cache.get(token);
      if (!p || p.session !== session || p.expires <= Date.now())
        throw new Problem(409, "Preview again");
      if (
        new Set(rows).size !== rows.length ||
        rows.some((n) => !p.valid.has(n))
      )
        throw new Problem(400, "Invalid row selection");
      for (const n of rows)
        write(db, "contacts", {
          ...p.valid.get(n),
          evidence_note: "CSV " + p.digest + " row " + n,
        });
      return { inserted: rows.length, skipped: p.total - rows.length };
    },
    consume(token: string) {
      cache.delete(token);
    },
  };
}
