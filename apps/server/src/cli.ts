import { oauth } from "./google/oauth.js";
import { backup, schedule, restore } from "./backup.js";
import { worker } from "./queue.js";
import { reconcile } from "./outreach/events.js";
import { geminiKey } from "./protection.js";
import type { Row } from "./db.js";
import { settings } from "./config.js";
import { hash, open, seed } from "./db.js";
import { createApp } from "./app.js";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
const { dir, origin, demo } = settings();
const command = process.argv[2];
const file = join(dir, "pair.token");
if (command === "restore") {
  console.log(
    "Verified isolated copy:",
    restore(dir, demo, process.argv[3] ?? ""),
  );
} else if (command === "key") {
  const key = readFileSync(0, "utf8").trim();
  if (!key) throw Error("Provide a key via stdin");
  geminiKey(dir, key);
  console.log("Windows-protected credential saved");
} else if (command === "pair") {
  const token = randomBytes(32).toString("hex");
  writeFileSync(file, hash(token), { mode: 0o600 });
  console.log(
    "Paste once in Settings (" + (demo ? "demo" : "personal") + ")",
    token,
  );
} else {
  const db = open(join(dir, "pilot.sqlite"));
  if (command === "serve") {
    const app = createApp(
      db,
      origin,
      () => {
        try {
          return readFileSync(file, "utf8");
        } catch {
          return "";
        }
      },
      demo,
      {
        dir,
        google: oauth(dir, process.env),
        attachments: process.env.ATTACHMENT_DIR,
        allowCloud: process.env.AI_CLOUD_ENABLED === "true",
      },
    );
    const server = app.listen(4317, "127.0.0.1", () => {
      db.transaction(() => {
        db.exec(
          "UPDATE ai_requests SET state='interrupted' WHERE state='pending'",
        );
        for (const t of db.prepare("SELECT * FROM threads").all() as Row[])
          reconcile(db, t);
      })();
      const queue = worker(db, app.locals.handlers);
      const poll = () =>
        void queue.tick().catch(() => console.warn("Worker unavailable"));
      poll();
      const timer = setInterval(poll, 2000);
      const stopBackup = schedule(db, dir, demo);

      console.log(
        "HirePilot on 127.0.0.1:4317",
        demo ? "demo" : "personal",
        origin ? "" : "(pairing disabled until origin configured)",
      );
      for (const signal of ["SIGINT", "SIGTERM"])
        process.once(signal, () =>
          server.close(async () => {
            clearInterval(timer);
            app.locals.stopAI();
            queue.release();
            await stopBackup();
            db.close();
          }),
        );
    });
  } else {
    try {
      if (command === "backup") console.log(await backup(db, dir, demo));
      if (command === "seed" && demo) seed(db);
      console.log(command, "complete", demo ? "demo" : "personal");
    } finally {
      db.close();
    }
  }
}
