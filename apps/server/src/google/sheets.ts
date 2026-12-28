import { hash, now, type DB, type Row } from "../db.js";
import { setting, getSetting } from "../queue.js";
import { tabs, snapshot, type Tab, type Grid } from "../exports/projection.js";
import { check } from "../outreach/policy.js";
import type { GoogleAccess } from "./oauth.js";

export function plan(
  tab: Tab,
  local: Grid,
  remote: Grid,
  managed: Set<string>,
) {
  const columns = local[0].length;
  check(
    remote.length && JSON.stringify(remote[0]) === JSON.stringify(local[0]),
    "Changed tab headers",
  );
  const rows = new Map<string, number>();
  const wanted = new Map(local.slice(1).map((r) => [r[0], r]));
  const changes: Row[] = [];
  let inserted = 0,
    updated = 0,
    removed = 0;
  function write(index: number, row: string[]) {
    changes.push({
      range:
        tab + "!A" + index + ":" + String.fromCharCode(64 + columns) + index,
      values: [row],
    });
  }
  for (let i = 1; i < remote.length; i++) {
    const row = remote[i];
    if (!row.some(Boolean)) continue;
    const key = row[0];
    check(
      key &&
        !rows.has(key) &&
        row.length <= columns &&
        (managed.has(key) || wanted.has(key)),
      "Ambiguous remote ID or unexpected columns",
    );
    rows.set(key, i + 1);
    const value = wanted.get(key);
    if (!value) {
      write(i + 1, Array(columns).fill(""));
      removed++;
    } else if (value.some((v, k) => v !== (row[k] ?? ""))) {
      write(i + 1, value);
      updated++;
    }
  }
  let next = remote.length + 1;
  for (const [id, row] of wanted)
    if (!rows.has(id)) {
      write(next++, row);
      inserted++;
    }
  return { changes, inserted, updated, removed };
}
export const bookKey = (account: string) => "workbook:" + account;
export function sheetStatus(db: DB, account: string | null) {
  const book = account ? getSetting(db, bookKey(account)) : null;
  const data = snapshot(db);
  let pendingRemoval = 0;
  if (book) {
    for (const t of tabs) {
      const localIds = new Set(data[t].slice(1).map((r) => r[0]));
      const managed = db
        .prepare("SELECT record_id FROM sheet_rows WHERE book=? AND tab=?")
        .all(book.id, t) as Row[];
      for (const row of managed) if (!localIds.has(row.record_id)) pendingRemoval++;
    }
  }
  const hasManagedRows = !!(
    db.prepare("SELECT 1 FROM sheet_rows LIMIT 1").get()
  );
  return {
    book,
    pending: !!book && book.digest !== hash(JSON.stringify(data)),
    pendingRemoval,
    hasManagedRows,
    fields: Object.fromEntries(tabs.map((t) => [t, data[t][0]])),
  };
}
export async function sheets(
  db: DB,
  access: GoogleAccess,
  account: string,
  initialize: boolean,
  guard: () => void,
) {
  const key = bookKey(account);
  const call = (path: string, body?: Row) =>
    access.request("sheets", account, path, body, guard);
  const local = snapshot(db);
  const book = getSetting(db, key);
  if (initialize) {
    check(!book, "Workbook already initialized");
    const sheets = tabs.map((title, i) => ({
      properties: {
        title,
        sheetId: i + 1,
        gridProperties: {
          rowCount: Math.max(1000, local[title].length + 100),
          columnCount: 26,
        },
      },
      data: [
        {
          rowData: [
            {
              values: local[title][0].map((stringValue) => ({
                userEnteredValue: { stringValue },
              })),
            },
          ],
        },
      ],
    }));
    const created = await call("", {
      properties: { title: "HirePilot AI — Job Tracker" },
      sheets,
    });
    check(
      typeof created.spreadsheetId === "string" &&
        /^[\w-]+$/.test(created.spreadsheetId),
      "Missing workbook ID",
    );
    const receipt = { id: created.spreadsheetId, version: 1, created: now() };
    return { receipt, commit: () => setting(db, key, receipt) };
  }
  check(book, "Initialize workbook first");
  const base = "/" + encodeURIComponent(book.id);
  const meta = await call(
    base +
      "?fields=spreadsheetId,sheets(properties(sheetId,title,gridProperties(rowCount)))",
  );
  check(
    meta.spreadsheetId === book.id &&
      tabs.every((t, i) =>
        meta.sheets.some(
          (r: Row) =>
            r.properties.sheetId === i + 1 && r.properties.title === t,
        ),
      ),
    "Unexpected workbook or tab",
  );
  const remote = await call(
    base +
      "/values:batchGet?valueRenderOption=FORMULA&" +
      tabs.map((t) => "ranges=" + t + "!A%3AZ").join("&"),
  );
  check(remote.valueRanges?.length === tabs.length, "Missing tabs");
  const changes: Row[] = [];
  const requests: Row[] = [];
  const counts = { inserted: 0, updated: 0, removed: 0 };
  for (const [i, t] of tabs.entries()) {
    const managed = new Set(
      (
        db
          .prepare("SELECT record_id FROM sheet_rows WHERE book=? AND tab=?")
          .all(book.id, t) as Row[]
      ).map((x) => x.record_id),
    );
    const existing = remote.valueRanges[i].values ?? [];
    const planForTab = plan(t, local[t], existing, managed);
    const capacity = meta.sheets.find((r: Row) => r.properties.title === t)
      .properties.gridProperties?.rowCount;
    const needed = existing.length + planForTab.inserted;
    if (needed > capacity)
      requests.push({
        appendDimension: {
          sheetId: i + 1,
          dimension: "ROWS",
          length: needed - capacity + 100,
        },
      });
    changes.push(...planForTab.changes);
    counts.inserted += planForTab.inserted;
    counts.updated += planForTab.updated;
    counts.removed += planForTab.removed;
  }
  if (requests.length) await call(base + ":batchUpdate", { requests });
  for (let i = 0; i < changes.length; i += 150)
    await call(base + "/values:batchUpdate", {
      valueInputOption: "RAW",
      data: changes.slice(i, i + 150),
    });
  const receipt = {
    ...book,
    ...counts,
    synced: now(),
    digest: hash(JSON.stringify(local)),
  };
  return {
    receipt,
    commit: () => {
      db.prepare("DELETE FROM sheet_rows WHERE book=?").run(book.id);
      const insert = db.prepare("INSERT INTO sheet_rows VALUES(?,?,?,?)");
      for (const t of tabs)
        for (const row of local[t].slice(1))
          insert.run(book.id, t, row[0], hash(JSON.stringify(row)));
      setting(db, key, receipt);
    },
  };
}
