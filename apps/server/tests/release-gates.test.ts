import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { open, migrate, seed, one, save, now, hash, type DB, type Row } from "../src/db.js";
import { worker, getSetting } from "../src/queue.js";
import { backup, restore } from "../src/backup.js";
import { saveProfile } from "../src/profile.js";
import { createThread } from "../src/outreach/policy.js";
import { generate, action } from "../src/outreach/drafts.js";
import { event } from "../src/outreach/events.js";
import { write } from "../src/records.js";
import { csv, snapshot, tabs } from "../src/exports/projection.js";
import { sheets, sheetStatus } from "../src/google/sheets.js";
import { gmail } from "../src/google/gmail.js";
import { oauth, type GoogleAccess } from "../src/google/oauth.js";

const migrationsDir = fileURLToPath(new URL("../migrations/", import.meta.url));
const serverSrcDir = fileURLToPath(new URL("../src/", import.meta.url));

describe("Day 13 release gates", () => {
  let db: DB, dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "hp-gates-"));
    db = open(join(dir, "pilot.sqlite"));
    seed(db);
    saveProfile(db, {
      expectedVersion: 0,
      profile: { displayName: "Synthetic Candidate" },
    });
  });

  afterEach(() => {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("enforces that Gmail and OAuth modules never invoke a send endpoint", () => {
    for (const rel of ["google/gmail.ts", "google/oauth.ts"]) {
      const code = readFileSync(join(serverSrcDir, rel), "utf8");
      expect(code).not.toMatch(/messages\/send|drafts\/send|\/send["'`]/);
      expect(code).not.toMatch(/\.send\s*\(/);
    }
  });

  it("handles Sheets batchGet responses with missing values arrays and tracks pendingRemoval", async () => {
    let bookId = "";
    const grids = snapshot(db);
    const fake: GoogleAccess = {
      ...oauth(),
      status: () => ({
        account: "acct",
        connected: ["sheets"],
        enabled: ["sheets"],
        reauth: false,
        label: "a***",
      }),
      request: async (_feature, _account, path, body, guard) => {
        guard?.();
        if (!path) {
          bookId = "book-empty-tab";
          return { spreadsheetId: bookId };
        }
        if (path.includes("?fields"))
          return {
            spreadsheetId: bookId,
            sheets: tabs.map((title, i) => ({
              properties: { title, sheetId: i + 1, gridProperties: { rowCount: 1000 } },
            })),
          };
        if (path.includes("batchGet"))
          return {
            // Simulate an API response where one tab omits `values` completely.
            valueRanges: tabs.map((t, i) =>
              i === 0 ? { values: [grids[t][0]] } : {},
            ),
          };
        expect((body as Row).valueInputOption).toBe("RAW");
        return {};
      },
    };

    // Initialize workbook
    const init = await sheets(db, fake, "acct", true, () => {});
    init.commit();

    // Sync with missing `values` on tabs > 0 should reject header check cleanly (not throw TypeError)
    await expect(sheets(db, fake, "acct", false, () => {})).rejects.toThrow(
      "Changed tab headers",
    );

    // Sync with valid headers and no data rows works
    const validFake: GoogleAccess = {
      ...fake,
      request: async (_feature, _account, path, body, guard) => {
        guard?.();
        if (path.includes("?fields"))
          return {
            spreadsheetId: bookId,
            sheets: tabs.map((title, i) => ({
              properties: { title, sheetId: i + 1, gridProperties: { rowCount: 1000 } },
            })),
          };
        if (path.includes("batchGet"))
          return {
            valueRanges: tabs.map((t) => ({ values: [grids[t][0]] })),
          };
        expect((body as Row).valueInputOption).toBe("RAW");
        return {};
      },
    };
    const synced = await sheets(db, validFake, "acct", false, () => {});
    synced.commit();

    expect(sheetStatus(db, "acct").pendingRemoval).toBe(0);
    expect(sheetStatus(db, null).hasManagedRows).toBe(true);

    // Delete a synced job locally and verify pendingRemoval increments
    const jobId = grids.Jobs[1][0];
    db.prepare("DELETE FROM jobs WHERE id=?").run(jobId);
    expect(sheetStatus(db, "acct").pendingRemoval).toBe(1);
  });

  it("blocks Gmail dispatch when a PDF attachment changes or contact opts out while queued", async () => {
    const pdfPath = join(dir, "resume.pdf");
    const original = Buffer.from("%PDF-1.4\n%original\n");
    writeFileSync(pdfPath, original);
    const contact = db.prepare("SELECT * FROM contacts").get() as Row;
    const campaign = db.prepare("SELECT * FROM campaigns").get() as Row;
    write(db, "contacts", { verified: true }, contact.id);
    const t = createThread(db, {
      contactId: contact.id,
      campaignId: campaign.id,
      channel: "email",
    });
    const d = generate(db, { threadId: t.id, kind: "application" });
    const attachment = JSON.stringify({
      name: "resume.pdf",
      size: original.length,
      digest: createHash("sha256").update(original).digest("hex"),
    });
    db.prepare("UPDATE drafts SET attachment_json=? WHERE id=?").run(attachment, d.id);
    const approved = action(db, d.id, "approve", { expectedRevision: 1 }, dir);

    let calls = 0;
    const fake: GoogleAccess = {
      ...oauth(),
      request: async () => {
        calls++;
        return { id: "should-not-create" };
      },
    };

    // Mutate PDF after approval
    writeFileSync(pdfPath, Buffer.from("%PDF-1.4\n%tampered\n"));
    await expect(
      gmail(
        db,
        fake,
        "acct",
        {
          draftId: d.id,
          expectedRevision: 1,
          approvedHash: approved.approved_hash,
        },
        () => {},
        dir,
      ),
    ).rejects.toThrow();
    expect(calls).toBe(0);

    // Restore original PDF, then suppress contact
    writeFileSync(pdfPath, original);
    write(db, "contacts", { suppressed: true }, contact.id);
    await expect(
      gmail(
        db,
        fake,
        "acct",
        {
          draftId: d.id,
          expectedRevision: 1,
          approvedHash: approved.approved_hash,
        },
        () => {},
        dir,
      ),
    ).rejects.toThrow();
    expect(calls).toBe(0);
  });

  it("never leaks synthetic secret markers into CSV exports or Sheets projections", () => {
    const marker = "SECRET_MARKER_XYZ_98765";
    const contact = db.prepare("SELECT * FROM contacts").get() as Row;
    const campaign = db.prepare("SELECT * FROM campaigns").get() as Row;
    db.prepare("UPDATE contacts SET evidence_note=?, email_normalized=? WHERE id=?").run(
      marker,
      "secret." + marker.toLowerCase() + "@example.org",
      contact.id,
    );
    const t = createThread(db, {
      contactId: contact.id,
      campaignId: campaign.id,
      channel: "email",
    });
    const d = generate(db, { threadId: t.id, kind: "application" });
    db.prepare("UPDATE drafts SET body=? WHERE id=?").run(
      "Private body containing " + marker,
      d.id,
    );

    const appCsv = csv(db, "Applications");
    const outreachCsv = csv(db, "Outreach");
    const snap = JSON.stringify(snapshot(db));
    expect(appCsv).not.toContain(marker);
    expect(outreachCsv).not.toContain(marker);
    expect(snap).not.toContain(marker);
  });

  it("marks expired leases for Gmail and workbook init as uncertain without retry", async () => {
    const expired = new Date(Date.now() - 60000).toISOString();
    const g = save(db, "queue", {
      kind: "create_gmail_draft",
      operation: "gmail",
      state: "running",
      lease_until: expired,
      dedupe_key: randomUUID(),
      next_run_at: expired,
      payload_json: "{}",
    });
    const init = save(db, "queue", {
      kind: "sheet_sync",
      operation: "initialize",
      state: "running",
      lease_until: expired,
      dedupe_key: randomUUID(),
      next_run_at: expired,
      payload_json: "{}",
    });
    const calls: string[] = [];
    const w = worker(db, {
      create_gmail_draft: async () => {
        calls.push("gmail");
        return { status: "done" };
      },
      sheet_sync: async () => {
        calls.push("sheets");
        return { status: "done" };
      },
    });
    await w.tick();
    expect(one(db, "queue", g.id).state).toBe("uncertain");
    expect(one(db, "queue", init.id).state).toBe("uncertain");
    expect(calls).toHaveLength(0);
  });

  it.runIf(process.platform === "win32")(
    "upgrades and restores a schema-5 backup into schema 6 safely",
    async () => {
      const legacyDir = mkdtempSync(join(tmpdir(), "hp-schema5-"));
      const legacyPath = join(legacyDir, "pilot.sqlite");
      try {
        const s5Dir = mkdtempSync(join(tmpdir(), "hp-m5-"));
        try {
          for (const f of [
            "001_initial.sql",
            "002_profile_matching.sql",
            "003_outreach.sql",
            "004_recovery.sql",
            "005_ai.sql",
          ])
            writeFileSync(join(s5Dir, f), readFileSync(join(migrationsDir, f)));
          const legacyDb = new Database(legacyPath);
          try {
            legacyDb.pragma("foreign_keys=ON");
            legacyDb.pragma("journal_mode=WAL");
            migrate(legacyDb, s5Dir);
            seed(legacyDb);
            saveProfile(legacyDb, {
              expectedVersion: 0,
              profile: { displayName: "Legacy Candidate" },
            });
            const contact = legacyDb.prepare("SELECT * FROM contacts").get() as Row;
            const campaign = legacyDb.prepare("SELECT * FROM campaigns").get() as Row;
            legacyDb
              .prepare("UPDATE contacts SET email_verified_at=? WHERE id=?")
              .run(now(), contact.id);
            const t = createThread(legacyDb, {
              contactId: contact.id,
              campaignId: campaign.id,
              channel: "email",
            });
            const d = generate(legacyDb, { threadId: t.id, kind: "application" });
            action(legacyDb, d.id, "approve", { expectedRevision: 1 });
            event(
              legacyDb,
              t.id,
              {
                expectedVersion: 1,
                eventType: "message_sent",
                observedAt: now(),
                note: "Legacy confirmed send",
              },
              "legacy-send",
            );
            save(legacyDb, "queue", {
              kind: "sheet_sync",
              dedupe_key: hash("legacy-sync"),
              next_run_at: now(),
              payload_json: "{}",
            });

            const snapName = await backup(legacyDb, legacyDir, true);
            const restoredDir = restore(legacyDir, true, snapName);
            const restored = open(join(restoredDir, "pilot.sqlite"));
            try {
              expect(
                (restored.prepare("SELECT max(version) v FROM schema_migrations").get() as Row).v,
              ).toBe(6);
              expect(getSetting(restored, "paused")).toBe(true);
              expect(one(restored, "drafts", d.id).status).toBe("editable");
              expect(
                restored.prepare("SELECT count(*) n FROM tasks").get(),
              ).toEqual({ n: 1 });
              expect(
                restored.prepare("SELECT state FROM queue").get(),
              ).toEqual({ state: "cancelled" });
            } finally {
              restored.close();
            }
          } finally {
            legacyDb.close();
          }
        } finally {
          rmSync(s5Dir, { recursive: true, force: true });
        }
      } finally {
        rmSync(legacyDir, { recursive: true, force: true });
      }
    },
    20000,
  );
});
