import { randomUUID } from "node:crypto";
import { aiOptions, aiInput, requirements } from "@hp/shared";
import { hash, one, now, type DB, type Row } from "../db.js";
import { claims, profile } from "../profile.js";
import { check, context, template } from "../outreach/policy.js";
import { getSetting, setting } from "../queue.js";
import { outputs, type Task, type Provider } from "./provider.js";
export const options = (db: DB) =>
  aiOptions.parse(
    getSetting(db, "ai") ?? {
      provider: "template",
      model: "",
      cloud: false,
      limit: 0,
    },
  );
const day = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
export function usage(db: DB) {
  return (
    (db.prepare("SELECT calls FROM ai_usage WHERE day=?").get(day()) as Row)
      ?.calls ?? 0
  );
}
export function configure(db: DB, input: unknown) {
  const cfg = aiOptions.parse(input);
  check(
    cfg.provider === "template" ||
      (cfg.model && !cfg.model.includes("..") && !cfg.model.includes("/")),
    "Select an installed or supported model",
    400,
  );
  if (cfg.provider === "ollama")
    check(!/cloud/i.test(cfg.model), "Choose an installed local model", 400);
  if (cfg.provider === "gemini")
    check(cfg.cloud && cfg.limit, "Enable cloud and choose a daily limit", 400);
  if (cfg.provider !== "gemini") cfg.cloud = false;
  setting(db, "ai", cfg);
  setting(db, "aiEpoch", randomUUID());
  db.prepare(
    "UPDATE ai_requests SET state='interrupted',result_json=NULL WHERE state='pending'",
  ).run();
  return cfg;
}
const redact = (v: string) =>
  v.replace(
    /https?:\/\/\S+|[\w.+-]+@[\w.-]+|(?:\+?\d[\d\s()-]{7,}\d)|(?:bearer|password|secret|token|api[_ -]?key)\s*[:= ]+\S+|[A-Za-z0-9_-]{32,}/gi,
    "[redacted]",
  );
function prepare(db: DB, raw: unknown) {
  const b = aiInput.parse(raw),
    cfg = options(db);
  let data: Row = {},
    fallback: Row = {},
    meta: Row = {},
    stamp: unknown;
  if (b.task === "draft_outreach") {
    check(b.draftId, "Select a draft");
    const d = one(db, "drafts", b.draftId);
    check(d.status === "editable", "Edit or revoke approval before generating");
    const x = context(
      db,
      d.thread_id,
      d.kind,
      JSON.parse(d.evidence_json).map((a: Row) => a.id),
    );
    check(x.fingerprint === d.context_hash, "Refresh the draft first");
    meta = { draftId: d.id, revision: d.revision, fingerprint: x.fingerprint };
    data = {
      kind: d.kind,
      channel: x.t.channel,
      facts: x.job
        ? [
            { id: "role", text: redact(x.job.title) },
            { id: "company", text: redact(x.company!.name) },
          ]
        : [],
      claims: x.selected.map((c, i) => ({
        id: "c" + i,
        text: redact(c.claimText),
        kind: c.kind,
      })),
    };
    fallback = {
      ...template(x, d.kind),
      warnings: ["Review the local template before use"],
    };
  } else {
    check(b.jobId, "Select an opening");
    const j = one(db, "jobs", b.jobId),
      r = requirements.parse(JSON.parse(j.requirements_json));
    const c = b.campaignId ? one(db, "campaigns", b.campaignId) : null;
    stamp = [j.updated_at, profile(db).version, c?.version];
    meta = { jobId: j.id, jobUpdatedAt: j.updated_at };
    if (b.task === "extract_job") {
      data = { title: redact(j.title), text: redact(j.jd_text) };
      fallback = {
        required: [],
        preferred: [],
        uncertainties: ["Review the original listing manually"],
      };
    } else {
      data = {
        requirements: [...r.required, ...r.preferred].map(redact),
        claims: claims(db).map((c, i) => ({
          id: "c" + i,
          text: redact(c.claimText),
          tags: c.tags.map(redact),
          kind: c.kind,
        })),
      };
      fallback = { supported: [], missing: data.requirements };
    }
  }
  const digest = hash(
    JSON.stringify([
      b.task,
      meta,
      data,
      stamp,
      cfg,
      getSetting(db, "aiEpoch"),
      "prompt-1",
      "schema-1",
    ]),
  );
  return { b, cfg, data, meta, digest, fallback };
}
export function preview(db: DB, raw: unknown) {
  const x = prepare(db, raw);
  return {
    payload: x.data,
    consentHash: x.digest,
    cloud: x.cfg.cloud,
    model: x.cfg.model,
  };
}
function validate(task: Task, raw: unknown, data: Row) {
  const result = outputs[task].parse(raw) as Row;
  const known = (id: string) => data.claims.some((c: Row) => c.id === id);
  if (task === "extract_job") {
    for (const r of [...result.required, ...result.preferred])
      check(
        data.text.includes(r.excerpt) &&
          r.excerpt.toLowerCase().includes(r.name.toLowerCase()),
        "Unsupported excerpt",
      );
  } else if (task === "map_evidence") {
    for (const r of result.supported)
      check(
        known(r.claimId) && data.requirements.includes(r.requirement),
        "Unsupported evidence",
      );
    for (const m of result.missing)
      check(data.requirements.includes(m), "Unknown requirement");
  } else {
    check(
      result.claimIds.every(known) &&
        result.sourceFactIds.every((id: string) =>
          data.facts.some((f: Row) => f.id === id),
        ),
      "Invalid citations",
    );
    check(
      data.channel === "email"
        ? result.subject?.trim() && !/[\r\n]/.test(result.subject)
        : result.subject === null,
      "Invalid subject",
    );
    check(
      !/(\{\{|\[.+?\]|https?:|@)/i.test(result.body) &&
        result.body.length <=
          (data.kind === "connection_note"
            ? 300
            : data.channel === "email"
              ? 4000
              : 1500),
      "Invalid body",
    );
  }
  return result;
}
export function aiService(db: DB, generate: Provider) {
  const running = new Set<AbortController>();
  const requests = new Map<string, unknown>();
  function read(id: string) {
    const r = one(db, "ai_requests", id);
    if (Date.now() - Date.parse(r.created_at) >= 86400000)
      return { state: "interrupted" };
    if (!requests.has(id) && r.state === "pending")
      return { state: "interrupted" };
    return {
      id,
      state: r.state,
      provider: r.provider,
      model: r.model,
      result: r.result_json ? JSON.parse(r.result_json) : null,
    };
  }
  function start(raw: unknown, key: string) {
    const x = prepare(db, raw);
    const { cfg, b, data, digest, meta, fallback } = x;
    const exists = db
      .prepare("SELECT * FROM ai_requests WHERE request_key=?")
      .get(key) as Row;
    if (exists) {
      check(exists.request_hash === digest, "Request changed");
      return { id: exists.id };
    }
    if (cfg.cloud)
      check(
        b.consentHash === digest,
        "Review the minimized cloud payload first",
        422,
      );
    const id = randomUUID();
    const cutoff = new Date(Date.now() - 86400000).toISOString();
    db.prepare(
      "DELETE FROM ai_requests WHERE created_at<? AND state<>'pending'",
    ).run(cutoff);
    const cached = db
      .prepare(
        "SELECT result_json FROM ai_requests WHERE context_hash=? AND state='done' AND created_at>=?",
      )
      .get(digest, cutoff) as Row;
    db.prepare(
      "INSERT INTO ai_requests VALUES(?,?,?,?,?,?,?,'pending',NULL,?)",
    ).run(id, key, digest, digest, b.task, cfg.provider, cfg.model, now());
    function finish(state: string, result: Row) {
      db.prepare(
        "UPDATE ai_requests SET state=?,result_json=? WHERE id=? AND state='pending'",
      ).run(state, JSON.stringify({ ...result, ...meta }), id);
    }
    function local(reason: string) {
      finish("fallback", { ...fallback, reason });
    }
    if (cached) {
      finish("done", JSON.parse(cached.result_json));
      return { id };
    }
    if (cfg.provider === "template" || JSON.stringify(data).length > 16000) {
      local(cfg.provider === "template" ? "Template mode" : "Input too large");
      return { id };
    }
    requests.set(id, raw);
    const controller = new AbortController();
    running.add(controller);
    async function execute() {
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          if (!db.open || controller.signal.aborted) return;
          if (prepare(db, raw).digest !== digest) {
            finish("interrupted", {});
            return;
          }
          if (cfg.cloud) {
            const reserved = db
              .prepare(
                "INSERT INTO ai_usage(day,calls) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET calls=calls+1 WHERE calls<?",
              )
              .run(day(), cfg.limit);
            if (!reserved.changes) {
              local("Daily limit reached");
              return;
            }
          }
          try {
            const signal = AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(cfg.timeout),
            ]);
            const response = await Promise.race([
              generate(b.task, data, cfg, signal),
              new Promise<never>((_, reject) =>
                signal.addEventListener(
                  "abort",
                  () => reject(Error("Timeout")),
                  { once: true },
                ),
              ),
            ]);
            if (!db.open || controller.signal.aborted) return;
            if (signal.aborted) throw Error("Timeout");
            if (prepare(db, raw).digest !== digest) {
              finish("interrupted", {});
              return;
            }
            finish("done", validate(b.task, response, data));
            return;
          } catch (e) {
            if (!db.open || controller.signal.aborted) return;
            if (prepare(db, raw).digest !== digest) {
              finish("interrupted", {});
              return;
            }
            if (attempt === 0 && [502, 503, 504].includes((e as Row).status))
              continue;
            local("Provider unavailable or invalid response");
            return;
          }
        }
      } catch {
        if (db.open) finish("interrupted", {});
      } finally {
        running.delete(controller);
        requests.delete(id);
      }
    }
    void execute();
    return { id };
  }
  function abort() {
    for (const c of running) c.abort();
    running.clear();
    requests.clear();
  }
  return { start, read, abort };
}
