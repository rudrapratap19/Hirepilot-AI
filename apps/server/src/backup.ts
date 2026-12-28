import Database from "better-sqlite3";
import {
  randomBytes,
  randomUUID,
  createCipheriv,
  createDecipheriv,
  createHash,
} from "node:crypto";
import { join } from "node:path";
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  lstatSync,
  renameSync,
  rmSync,
} from "node:fs";
import { type DB, type Row, now, migrate } from "./db.js";
import { seal, unseal } from "./protection.js";
import { setting, getSetting } from "./queue.js";
import { check } from "./outreach/policy.js";

function folder(dir: string) {
  const path = join(dir, "backups");
  mkdirSync(path, { recursive: true, mode: 0o700 });
  check(!lstatSync(path).isSymbolicLink(), "Linked backup folder");
  return path;
}
function verify(db: DB) {
  check(
    db.pragma("integrity_check", { simple: true }) === "ok" &&
      !(db.pragma("foreign_key_check") as unknown[]).length,
    "Damaged backup",
  );
  check(
    [5, 6].includes(
      (db.prepare("SELECT max(version) v FROM schema_migrations").get() as Row)
        .v,
    ),
    "Unsupported schema",
  );
  return Object.fromEntries(
    [
      "companies",
      "jobs",
      "applications",
      "contacts",
      "threads",
      "drafts",
      "draft_revisions",
      "events",
      "tasks",
    ].map((t) => [
      t,
      (db.prepare("SELECT count(*) n FROM " + t).get() as Row).n,
    ]),
  );
}
const checksum = (b: Buffer) => createHash("sha256").update(b).digest("hex");
export async function backup(db: DB, dir: string, demo: boolean) {
  const path = folder(dir),
    name = now().replace(/[:.]/g, "-") + "-" + randomUUID() + ".hp";
  const out = join(path, name),
    tmp = out + ".working";
  try {
    await db.backup(tmp);
    const copy = new Database(tmp, { readonly: true });
    let counts;
    try {
      counts = verify(copy);
    } finally {
      copy.close();
    }
    const key = randomBytes(32),
      iv = randomBytes(12),
      cipher = createCipheriv("aes-256-gcm", key, iv);
    const manifest = {
      demo,
      counts,
      created: now(),
      wrapped: seal(key).toString("base64"),
      iv: iv.toString("base64"),
    };
    cipher.setAAD(Buffer.from(JSON.stringify(manifest)));
    const encrypted = Buffer.concat([
      cipher.update(readFileSync(tmp)),
      cipher.final(),
      cipher.getAuthTag(),
    ]);
    writeFileSync(out + ".partial", encrypted, { flag: "wx", mode: 0o600 });
    writeFileSync(
      out + ".json",
      JSON.stringify({ manifest, checksum: checksum(encrypted) }),
      { flag: "wx" },
    );
    renameSync(out + ".partial", out);
    setting(db, "lastBackup", { name, at: now(), counts });
    setting(db, "backupError", null);
    return name;
  } finally {
    for (const ext of ["", "-wal", "-shm"]) rmSync(tmp + ext, { force: true });
  }
}
export function restore(dir: string, demo: boolean, name: string) {
  check(/^[\w-]+\.hp$/.test(name), "Supply a backup filename only");
  const path = join(folder(dir), name);
  for (const f of [path, path + ".json"])
    check(
      !lstatSync(f).isSymbolicLink() && lstatSync(f).nlink === 1,
      "Linked backup file",
    );
  const encrypted = readFileSync(path);
  const { manifest, checksum: expected } = JSON.parse(
    readFileSync(path + ".json", "utf8"),
  );
  check(
    manifest.demo === demo && checksum(encrypted) === expected,
    "Wrong mode or damaged backup",
  );
  const cipher = createDecipheriv(
    "aes-256-gcm",
    unseal(Buffer.from(manifest.wrapped, "base64")),
    Buffer.from(manifest.iv, "base64"),
  );
  cipher.setAAD(Buffer.from(JSON.stringify(manifest)));
  cipher.setAuthTag(encrypted.subarray(-16));
  const data = Buffer.concat([
    cipher.update(encrypted.subarray(0, -16)),
    cipher.final(),
  ]);
  const target = join(dir, "restored-" + randomUUID());
  mkdirSync(target, { mode: 0o700 });
  const file = join(target, "pilot.sqlite");
  writeFileSync(file, data, { flag: "wx", mode: 0o600 });
  const copy = new Database(file);
  try {
    check(
      JSON.stringify(verify(copy)) === JSON.stringify(manifest.counts),
      "Record counts differ",
    );
    migrate(copy);
    copy.transaction(() => {
      setting(copy, "paused", true);
      setting(copy, "ai", null);
      copy.exec(`DELETE FROM worker_lock;DELETE FROM idempotency; DELETE FROM ai_requests;
 UPDATE queue SET state='uncertain' WHERE state='running'; UPDATE queue SET state='cancelled' WHERE state IN ('ready','retry');
 UPDATE drafts SET status='editable',approved_hash=NULL,approved_at=NULL,expires_at=NULL WHERE status='approved';`);
    })();
    verify(copy);
  } finally {
    copy.close();
  }
  return target;
}
export function schedule(db: DB, dir: string, demo: boolean) {
  const day = (ms: number) =>
    new Date(ms + 19800000).toISOString().slice(0, 10);
  let pending: Promise<unknown> | undefined;
  function run() {
    if (
      !pending &&
      day(Date.parse(getSetting(db, "lastBackup")?.at ?? "1970-01-01")) !==
        day(Date.now())
    ) {
      pending = backup(db, dir, demo)
        .catch(() =>
          setting(
            db,
            "backupError",
            "Backup failed. Check disk access and Windows protection.",
          ),
        )
        .finally(() => {
          pending = undefined;
        });
    }
  }
  run();
  const timer = setInterval(run, 3600000);
  return async () => {
    clearInterval(timer);
    await pending;
  };
}
