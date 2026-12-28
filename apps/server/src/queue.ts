import { randomUUID } from "node:crypto";
import { type DB, type Row, now, save, one } from "./db.js";
import { check } from "./outreach/policy.js";
export function getSetting(db: DB, key: string, fallback: any = null) {
  const row = db
    .prepare("SELECT value_json FROM settings WHERE key=?")
    .get(key) as Row;
  return row ? JSON.parse(row.value_json) : fallback;
}
export function setting(db: DB, key: string, value: unknown) {
  db.prepare("INSERT OR REPLACE INTO settings VALUES(?,?,?)").run(
    key,
    JSON.stringify(value),
    now(),
  );
}
export function cancelWork(db: DB, id: string) {
  const row = one(db, "queue", id);
  check(
    ["ready", "retry"].includes(row.state),
    "Only waiting work can be cancelled",
  );
  save(db, "queue", { state: "cancelled" }, id);
  return { id, state: "cancelled" };
}
export type Handler = (
  payload: Row,
  claim: Row,
) => Promise<{
  status: "done" | "retry" | "failed" | "uncertain";
  retryAfterMs?: number;
  error?: string;
  receipt?: Row;
  commit?: () => void;
}>;
export function worker(db: DB, handlers: Record<string, Handler> = {}) {
  const owner = randomUUID();
  let running = false;
  async function tick() {
    if (running) return;
    running = true;
    try {
      const claim = db
        .transaction(() => {
          const time = now(),
            lease = new Date(Date.now() + 60000).toISOString();
          const lock = db
            .prepare(
              "INSERT INTO worker_lock VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET owner=excluded.owner,until_at=excluded.until_at WHERE worker_lock.owner=? OR worker_lock.until_at<=?",
            )
            .run(owner, lease, owner, time);
          if (!lock.changes) return;
          db.prepare(
            `UPDATE queue SET state=CASE WHEN kind='create_gmail_draft' OR operation='initialize' THEN 'uncertain' WHEN attempts>=5 THEN 'failed' ELSE 'retry' END,owner=NULL,last_error_code='lease_expired', updated_at=? WHERE state='running' AND lease_until<=?`,
          ).run(time, time);
          if (getSetting(db, "paused", false)) return;
          const kinds = Object.keys(handlers);
          if (!kinds.length) return;
          const row = db
            .prepare(
              "SELECT * FROM queue WHERE state IN ('ready','retry') AND attempts<5 AND next_run_at<=? AND kind IN (SELECT value FROM json_each(?)) ORDER BY next_run_at LIMIT 1",
            )
            .get(time, JSON.stringify(kinds)) as Row;
          if (!row) return;
          return save(
            db,
            "queue",
            {
              state: "running",
              attempts: row.attempts + 1,
              owner,
              lease_until: lease,
            },
            row.id,
          );
        })
        .immediate();
      if (!claim) return;
      let result: Awaited<ReturnType<Handler>>;
      try {
        result = await handlers[claim.kind](
          JSON.parse(claim.payload_json),
          claim,
        );
      } catch {
        result = {
          status:
            claim.kind === "sheet_sync" && claim.operation !== "initialize"
              ? "retry"
              : "uncertain",
        };
      }
      const state =
        result.status === "retry" && claim.attempts >= 5
          ? "failed"
          : result.status;
      const wait = Math.max(
        result.retryAfterMs ?? 0,
        Math.min(
          900000,
          30000 * 2 ** (claim.attempts - 1) * (1 + Math.random() * 0.2),
        ),
      );
      db.transaction(() => {
        const completed = db
          .prepare(
            "UPDATE queue SET state=?,result_json=?,owner=NULL,lease_until=NULL,updated_at=?,next_run_at=?,last_error_code=? WHERE id=? AND owner=? AND state='running' AND lease_until>?",
          )
          .run(
            state,
            result.receipt ? JSON.stringify(result.receipt) : null,
            now(),
            new Date(Date.now() + wait).toISOString(),
            state === "done" ? null : (result.error ?? "handler_" + state),
            claim.id,
            owner,
            now(),
          );
        if (completed.changes) {
          if (state === "done") result.commit?.();
        } else if (result.receipt)
          db.prepare(
            "UPDATE queue SET state='uncertain',result_json=?,last_error_code='late_success' WHERE id=? AND state<>'done'",
          ).run(JSON.stringify(result.receipt), claim.id);
      }).immediate();
    } finally {
      running = false;
    }
  }
  return {
    tick,
    release: () =>
      db.prepare("DELETE FROM worker_lock WHERE owner=?").run(owner),
  };
}
