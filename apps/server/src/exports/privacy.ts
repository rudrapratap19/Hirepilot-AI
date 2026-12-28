import { randomUUID } from "node:crypto";
import { confirmDelete, deleteScope } from "@hp/shared";
import { type DB, type Row, hash, one } from "../db.js";
import { check } from "../outreach/policy.js";
export function identity(value: string) {
  return hash("stop:" + value.trim().toLowerCase());
}
export function privacy(db: DB) {
  const tokens = new Map<string, { digest: string; until: number }>();
  function inspect(scope: string, id: string) {
    const record = one(
      db,
      scope === "contact"
        ? "contacts"
        : scope === "job"
          ? "jobs"
          : "applications",
      id,
    );
    const rows = (sql: string, ...args: string[]) =>
      db.prepare(sql).all(...args) as Row[];
    const threads =
      scope === "application"
        ? []
        : rows(
            "SELECT * FROM threads WHERE " +
              (scope === "contact" ? "contact_id" : "job_id") +
              "=?",
            id,
          );
    const applications =
      scope === "contact"
        ? []
        : scope === "job"
          ? rows("SELECT * FROM applications WHERE job_id=?", id)
          : [record];
    const ids = (list: Row[]) => JSON.stringify(list.map((r) => r.id));
    const drafts = rows(
      "SELECT * FROM drafts WHERE thread_id IN (SELECT value FROM json_each(?))",
      ids(threads),
    );
    const tasks = rows(
      "SELECT * FROM tasks WHERE thread_id IN (SELECT value FROM json_each(?)) OR application_id IN (SELECT value FROM json_each(?))",
      ids(threads),
      ids(applications),
    );
    const targets = ids([
      ...threads,
      ...applications,
      ...drafts,
      ...tasks,
      record,
    ]);
    const revisions = rows(
      "SELECT draft_id,revision FROM draft_revisions WHERE draft_id IN (SELECT value FROM json_each(?))",
      ids(drafts),
    );
    const events = rows(
      "SELECT * FROM events WHERE entity_id IN (SELECT value FROM json_each(?))",
      targets,
    );
    const work = rows(
      "SELECT * FROM queue WHERE json_extract(payload_json,'$.draftId') IN (SELECT value FROM json_each(?)) OR json_extract(payload_json,'$.threadId') IN (SELECT value FROM json_each(?))",
      ids(drafts),
      ids(threads),
    );
    const matches =
      scope === "job" ? rows("SELECT * FROM matches WHERE job_id=?", id) : [];
    const refs = rows(
      "SELECT * FROM remote_refs WHERE entity_id IN (SELECT value FROM json_each(?))",
      targets,
    );
    const digest = hash(
      JSON.stringify({
        scope,
        id,
        record,
        threads,
        drafts,
        tasks,
        applications,
        events,
        work,
        revisions,
        matches,
        refs,
      }),
    );
    const counts = {
      threads: threads.length,
      applications: applications.length,
      drafts: drafts.length,
      revisions: revisions.length,
      tasks: tasks.length,
      events: events.length,
      queue: work.length,
      matches: matches.length,
      remoteLinks: refs.length,
    };
    return {
      record,
      ids,
      targets,
      threads,
      drafts,
      applications,
      tasks,
      work,
      counts,
      digest,
    };
  }
  return {
    preview(input: unknown) {
      const { scope, id } = deleteScope.parse(input);
      const { counts, digest, record } = inspect(scope, id);
      for (const [k, v] of tokens) if (v.until <= Date.now()) tokens.delete(k);
      if (tokens.size >= 50) tokens.delete(tokens.keys().next().value!);
      const token = randomUUID();
      tokens.set(token, { digest, until: Date.now() + 300000 });
      return {
        token,
        counts,
        label: record.name ?? record.title ?? record.id,
        warning:
          "Clears the local AI cache and replay receipts. Opt-outs remain blocked. Sync each connected workbook to remove managed rows. Existing Gmail drafts, backups and exported files remain.",
      };
    },
    remove(input: unknown) {
      const { scope, id, token } = confirmDelete.parse(input);
      const preview = tokens.get(token);
      const d = inspect(scope, id);
      check(
        preview && preview.until > Date.now() && preview.digest === d.digest,
        "Preview expired or data changed",
      );
      check(
        !d.work.some((w) => ["running", "uncertain"].includes(w.state)) &&
          !db
            .prepare(
              "SELECT 1 FROM queue WHERE kind='sheet_sync' AND state='running'",
            )
            .get(),
        "Reconcile active work before deleting",
      );
      check(
        !db.prepare("SELECT 1 FROM ai_requests WHERE state='pending'").get(),
        "Wait for AI requests to finish",
      );
      if (scope === "contact" && d.record.suppressed) {
        for (const key of [d.record.email_normalized, d.record.linkedin_url])
          if (key)
            db.prepare(
              "INSERT OR IGNORE INTO blocked_identities VALUES(?)",
            ).run(identity(key));
      }
      function remove(table: string, col: string, ids: string) {
        db.prepare(
          "DELETE FROM " +
            table +
            " WHERE " +
            col +
            " IN (SELECT value FROM json_each(?))",
        ).run(ids);
      }
      remove("queue", "id", d.ids(d.work));
      remove("remote_refs", "entity_id", d.targets);
      remove("events", "entity_id", d.targets);
      remove("tasks", "id", d.ids(d.tasks));
      remove("draft_revisions", "draft_id", d.ids(d.drafts));
      remove("drafts", "id", d.ids(d.drafts));
      remove("threads", "id", d.ids(d.threads));
      remove("applications", "id", d.ids(d.applications));
      if (scope === "job") db.prepare("DELETE FROM jobs WHERE id=?").run(id);
      if (scope === "contact")
        db.prepare("DELETE FROM contacts WHERE id=?").run(id);
      db.exec("DELETE FROM idempotency; DELETE FROM ai_requests");
      tokens.delete(token);
      return { removed: d.counts };
    },
  };
}
