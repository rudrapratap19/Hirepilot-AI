import { expect, it, beforeEach, afterEach, vi } from "vitest";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { open, save, one, now, seed, type DB, type Row } from "../src/db.js";
import { backup, restore } from "../src/backup.js";
import { worker, setting, getSetting } from "../src/queue.js";
import { reconcile, event } from "../src/outreach/events.js";
import { tasks, changeTask } from "../src/tasks.js";
let db: DB, dir: string, path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hp-recovery-"));
  path = join(dir, "pilot.sqlite");
  db = open(path);
  seed(db);
});
afterEach(() => {
  vi.useRealTimers();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
function conversation() {
  const t = save(db, "threads", {
    channel: "email",
    contact_id: (db.prepare("SELECT id FROM contacts").get() as Row).id,
    campaign_id: (db.prepare("SELECT id FROM campaigns").get() as Row).id,
  });
  return event(
    db,
    t.id,
    {
      expectedVersion: 1,
      eventType: "message_sent",
      observedAt: now(),
      note: "Sample",
    },
    "sample",
  );
}
it("recovers due and snoozed tasks over two restarts", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T04:30:00Z"));
  const t = conversation();
  vi.setSystemTime(new Date("2027-01-08T04:30:00Z"));
  db.close();
  db = open(path);
  reconcile(db, t);
  const due = tasks(db, { dueBefore: now() }).items;
  expect(due).toHaveLength(1);
  changeTask(
    db,
    due[0].id,
    { expectedVersion: 1, dueAt: "2027-01-09T04:30:00Z" },
    true,
  );
  db.close();
  db = open(path);
  reconcile(db, t);
  expect(tasks(db, { dueBefore: now() }).items).toHaveLength(0);
  expect(tasks(db, {}).items).toHaveLength(1);
});
it("holds ambiguous Gmail work and bounds retries", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const gmail = save(db, "queue", {
    kind: "create_gmail_draft",
    state: "running",
    lease_until: now(),
    dedupe_key: "a",
    next_run_at: now(),
    payload_json: "{}",
  });
  const sync = save(db, "queue", {
    kind: "sheet_sync",
    dedupe_key: "s",
    next_run_at: now(),
    payload_json: "{}",
  });
  const w = worker(db, {
    sheet_sync: async () => ({ status: "retry" }),
    create_gmail_draft: async () => ({ status: "done" }),
  });
  setting(db, "paused", true);
  await w.tick();
  expect(one(db, "queue", gmail.id).state).toBe("uncertain");
  expect(one(db, "queue", sync.id).attempts).toBe(0);
  setting(db, "paused", false);
  for (let i = 0; i < 5; i++) {
    await w.tick();
    vi.setSystemTime(Date.now() + 1000000);
  }
  expect(one(db, "queue", sync.id)).toMatchObject({
    state: "failed",
    attempts: 5,
  });
});
it.runIf(process.platform === "win32")(
  "restores an encrypted WAL snapshot and rejects tampering",
  async () => {
    const t = conversation();
    const file = await backup(db, dir, true);
    const target = restore(dir, true, file);
    const copy = open(join(target, "pilot.sqlite"));
    try {
      expect(tasks(copy, {}).items[0].thread_id).toBe(t.id);
      expect(getSetting(copy, "paused")).toBe(true);
    } finally {
      copy.close();
    }
    expect(() => restore(dir, false, file)).toThrow();
    appendFileSync(join(dir, "backups", file), "bad");
    expect(() => restore(dir, true, file)).toThrow();
    expect(tasks(db, {}).items).toHaveLength(1);
  },
  20000,
);
