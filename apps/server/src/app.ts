import { routes, type Runtime } from "./routes.js";
import {
  claims,
  profile,
  saveProfile,
  saveClaim,
  campaigns,
  saveCampaign,
} from "./profile.js";
import { match, current } from "./matching/service.js";
import { dashboard, jobs } from "./dashboard.js";
import express, { type Request, type ErrorRequestHandler } from "express";
import helmet from "helmet";
import pino from "pino";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import * as s from "@hp/shared";
import { hash, Problem, one, save, now, type DB, type Row } from "./db.js";
import { write, advance } from "./records.js";
import { imports } from "./import.js";
const logger = pino({ enabled: !process.env.VITEST });
const base = "/api/v1";
const page = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  q: s.text.optional(),
  company_id: z.uuid().optional(),
  status: s.text.optional(),
  employment_type: s.employment.optional(),
  job_id: z.uuid().optional(),
});
export function createApp(
  db: DB,
  origin: string,
  credential: () => string,
  demo = false,
  runtime: Runtime = {},
) {
  const app = express();
  const csv = imports(db);
  app.use(helmet(), (req, res, next) => {
    res.set("X-Request-Id", randomUUID()).set("Cache-Control", "no-store");
    if (req.headers.host !== "127.0.0.1:4317")
      throw new Problem(403, "Host denied");
    if (req.headers.origin && req.headers.origin !== origin)
      throw new Problem(403, "Origin denied");
    if (origin && req.headers.origin === origin) {
      res.set({
        "Access-Control-Allow-Origin": origin,
        "Access-Control-Allow-Headers":
          "Authorization, Content-Type, Idempotency-Key",
        "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, OPTIONS",
      });
    }
    next();
  });
  app.get("/health", (_, res) => res.json({ ready: true }));
  app.use(
    base,
    (req, res, next) => {
      if (!origin || req.headers.origin !== origin)
        throw new Problem(403, "Origin denied");
      if (req.method === "OPTIONS") {
        res.sendStatus(204);
        return;
      }
      const expected = credential();
      const raw = req.headers.authorization ?? "";
      if (
        !/^Bearer [a-f0-9]{64}$/.test(raw) ||
        expected.length !== 64 ||
        !timingSafeEqual(Buffer.from(hash(raw.slice(7))), Buffer.from(expected))
      )
        throw new Problem(401, "Pair in Settings");
      res.locals.session = expected;
      if (["POST", "PUT", "PATCH"].includes(req.method)) {
        const preview = req.path === "/contacts/import/preview";
        if (!req.is(preview ? "text/csv" : "application/json"))
          throw new Problem(415, "Unexpected content type");
      }
      next();
    },
    express.json({ limit: "64kb" }),
  );
  app.get(base + "/session", (_, res) => res.json({ paired: true, demo }));
  app.get(base + "/profile", (_, res) =>
    res.json({ ...profile(db), claims: claims(db, false) }),
  );
  app.put(base + "/profile", (req, res) =>
    res.json(db.transaction(() => saveProfile(db, req.body)).immediate()),
  );
  post("/profile/claims", (body) => saveClaim(db, body));
  app.patch(base + "/profile/claims/:id", (req, res) =>
    res.json(
      db.transaction(() => saveClaim(db, req.body, safeId(req))).immediate(),
    ),
  );
  app.get(base + "/campaigns", (req, res) =>
    res.json({ items: campaigns(db, req.query.includeInactive === "true") }),
  );
  post("/campaigns", (body) => saveCampaign(db, body));
  app.patch(base + "/campaigns/:id", (req, res) =>
    res.json(
      db.transaction(() => saveCampaign(db, req.body, safeId(req))).immediate(),
    ),
  );
  post("/jobs/:id/match", (body, _, req) => match(db, safeId(req), body));
  app.get(base + "/jobs/:id/match", (req, res) =>
    res.json(current(db, safeId(req), z.uuid().parse(req.query.campaignId))),
  );
  app.get(base + "/dashboard", (req, res) =>
    res.json(dashboard(db, req.query)),
  );
  app.get(base + "/jobs", (req, res) => res.json(jobs(db, req.query)));
  function post(
    path: string,
    fn: (body: any, session: string, req: Request) => Row,
  ) {
    app.post(base + path, (req, res) => {
      const key = s.text.parse(req.get("Idempotency-Key"));
      const digest = hash(
        JSON.stringify(
          [path.includes(":") ? req.path : path, req.body],
          (_, v) =>
            v && typeof v === "object" && !Array.isArray(v)
              ? Object.fromEntries(
                  Object.keys(v)
                    .sort()
                    .map((k) => [k, v[k]]),
                )
              : v,
        ),
      );
      const result = db
        .transaction(() => {
          const prev = db
            .prepare("SELECT * FROM idempotency WHERE key=?")
            .get(key) as Row;
          if (prev) {
            if (prev.request_hash !== digest)
              throw new Problem(409, "Key already used");
            return JSON.parse(prev.response_json);
          }
          const data = fn(req.body, res.locals.session, req);
          db.prepare("INSERT INTO idempotency VALUES(?,?,?,?,?)").run(
            key,
            digest,
            201,
            JSON.stringify(data),
            now(),
          );
          return data;
        })
        .immediate();
      if (path === "/contacts/import/commit") csv.consume(req.body.token);
      res.status(201).json(result);
    });
  }
  routes(app, db, post, runtime);
  for (const [table, schema] of [
    ["companies", s.company],
    ["jobs", s.job],
    ["contacts", s.contact],
  ] as const) {
    const path = "/" + table;
    post(path, (b) => write(db, table, schema.parse(b)));
    app.patch(base + path + "/:id", (req, res) => {
      const patch = schema.partial().parse(req.body);
      res.json(
        db.transaction(() => write(db, table, patch, safeId(req))).immediate(),
      );
    });
  }
  function safeId(req: Request) {
    return z.uuid().parse(req.params.id);
  }
  for (const table of ["companies", "jobs", "contacts", "applications"]) {
    app.get(base + "/" + table + "/:id", (req, res) =>
      res.json(one(db, table, safeId(req))),
    );
    if (table === "jobs") continue;
    app.get(base + "/" + table, (req, res) => {
      const f = page.parse(req.query);
      const clauses = ["id>?"],
        args: unknown[] = [f.cursor ?? ""];
      for (const k of [
        "company_id",
        "employment_type",
        "status",
        "job_id",
      ] as const) {
        if (!f[k]) continue;
        if (
          !(
            {
              contacts: ["company_id"],
              applications: ["job_id", "status"],
            } as Record<string, string[]>
          )[table]?.includes(k)
        )
          throw new Problem(400, "Invalid filter");
        clauses.push(k + "=?");
        args.push(f[k]);
      }
      if (f.q) {
        const col = table === "applications" ? "status" : "name";
        clauses.push("instr(lower(" + col + "),lower(?))>0");
        args.push(f.q);
      }
      const items = db
        .prepare(
          "SELECT * FROM " +
            table +
            " WHERE " +
            clauses.join(" AND ") +
            " ORDER BY id LIMIT ?",
        )
        .all(...args, f.limit + 1) as Row[];
      const more = items.length > f.limit;
      if (more) items.pop();
      if (table === "applications")
        for (const item of items)
          item.history = db
            .prepare(
              "SELECT payload_json,created_at FROM events WHERE entity_type='application' AND entity_id=? ORDER BY rowid",
            )
            .all(item.id);
      res.json({ items, next: more ? items.at(-1)?.id : null });
    });
  }
  app.post(
    base + "/contacts/import/preview",
    express.raw({ type: "text/csv", limit: "1mb" }),
    (req, res) => {
      let raw;
      try {
        raw = new TextDecoder("utf-8", { fatal: true }).decode(req.body);
      } catch {
        throw new Problem(400, "Expected UTF-8 CSV");
      }
      res.json(csv.preview(raw, res.locals.session));
    },
  );
  post("/contacts/import/commit", (body, session) => csv.commit(body, session));
  post("/applications", (body) => {
    const { jobId, campaignId } = s.application.parse(body);
    one(db, "jobs", jobId);
    if (!one(db, "campaigns", campaignId).active)
      throw new Problem(409, "Choose an active campaign");
    return save(db, "applications", { job_id: jobId, campaign_id: campaignId });
  });
  app.patch(base + "/applications/:id/status", (req, res) =>
    res.json(
      db.transaction(() => advance(db, safeId(req), req.body)).immediate(),
    ),
  );
  app.use((_, res) => res.status(404).json({ error: "Unknown route" }));
  const errors: ErrorRequestHandler = (err, req, res, next) => {
    if (res.headersSent) return next(err);
    const invalid = err instanceof z.ZodError;
    const status =
      err instanceof Problem
        ? err.status
        : invalid
          ? 400
          : err.code?.startsWith("SQLITE_CONSTRAINT")
            ? 409
            : [400, 413, 415].includes(err.status)
              ? err.status
              : 500;
    const requestId = res.get("X-Request-Id");
    logger.warn({ requestId, status });
    res.status(status).json({
      requestId,
      error:
        err instanceof Problem
          ? err.message
          : invalid
            ? err.issues[0].path.join(".") + " " + err.issues[0].message
            : status === 409
              ? "Record conflict"
              : status === 413
                ? "Payload too large"
                : status === 500
                  ? "Internal error"
                  : "Invalid request",
      existing: err.existing,
    });
  };
  app.use(errors);
  return app;
}
