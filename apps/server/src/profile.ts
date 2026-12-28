import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  campaignSchema,
  campaignConfig,
  profileSchema,
  claimSchema,
  preset,
  version,
  type Claim,
} from "@hp/shared";
import { type DB, type Row, now, Problem, one } from "./db.js";
const conflict = () =>
  new Problem(
    409,
    "Changed in another tab. Refresh to review the current version.",
  );
export function profile(db: DB) {
  const row = db.prepare("SELECT * FROM profiles WHERE id='self'").get() as Row;
  return {
    version: row?.version ?? 0,
    profile: row ? profileSchema.parse(JSON.parse(row.data_json)) : null,
  };
}
export function claims(db: DB, verifiedOnly = true): Claim[] {
  return (
    db
      .prepare(
        "SELECT * FROM claims WHERE profile_id='self' AND (?=0 OR verified=1) ORDER BY id",
      )
      .all(Number(verifiedOnly)) as Row[]
  ).map((r) => ({
    id: r.id,
    ...claimSchema.parse({
      claimText: r.claim_text,
      evidenceRef: r.evidence_ref,
      tags: JSON.parse(r.tags_json),
      kind: r.kind,
      verified: !!r.verified,
    }),
  }));
}
function invalidate(db: DB) {
  db.prepare("UPDATE matches SET stale_at=? WHERE stale_at IS NULL").run(now());
}
export function saveProfile(db: DB, input: unknown) {
  const b = z
    .strictObject({ expectedVersion: version, profile: profileSchema })
    .parse(input);
  if (profile(db).version !== b.expectedVersion) throw conflict();
  db.prepare(
    "INSERT INTO profiles(id,data_json,version,updated_at) VALUES('self',?,?,?) ON CONFLICT(id) DO UPDATE SET data_json=excluded.data_json,version=excluded.version,updated_at=excluded.updated_at",
  ).run(JSON.stringify(b.profile), b.expectedVersion + 1, now());
  invalidate(db);
  return profile(db);
}
export function saveClaim(db: DB, input: unknown, id?: string) {
  const { expectedVersion, ...patch } = (
    id ? claimSchema.partial() : claimSchema
  )
    .extend({ expectedVersion: version })
    .parse(input);
  const current = profile(db);
  if (!current.profile) throw new Problem(422, "Save a profile first");
  if (current.version !== expectedVersion) throw conflict();
  const old = id ? claims(db, false).find((c) => c.id === id) : undefined;
  if (id && !old) throw new Problem(404, "Claim missing");
  const row = claimSchema.parse({
    claimText: old?.claimText,
    kind: old?.kind,
    verified: old?.verified,
    evidenceRef: old?.evidenceRef,
    tags: old?.tags,
    ...patch,
  });
  if (
    old &&
    (row.claimText !== old.claimText ||
      row.kind !== old.kind ||
      row.evidenceRef !== old.evidenceRef ||
      JSON.stringify(row.tags) !== JSON.stringify(old.tags))
  )
    row.verified = false;
  const key = id ?? randomUUID();
  db.prepare(
    "INSERT INTO claims(id,profile_id,claim_text,evidence_ref,tags_json,kind,verified,updated_at) VALUES(?,'self',?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET claim_text=excluded.claim_text,evidence_ref=excluded.evidence_ref,tags_json=excluded.tags_json,kind=excluded.kind,verified=excluded.verified,updated_at=excluded.updated_at",
  ).run(
    key,
    row.claimText,
    row.evidenceRef,
    JSON.stringify(row.tags),
    row.kind,
    Number(row.verified),
    now(),
  );
  db.prepare(
    "UPDATE profiles SET version=version+1,updated_at=? WHERE id='self'",
  ).run(now());
  invalidate(db);
  return { id: key, ...row, version: expectedVersion + 1 };
}
export function campaign(r: Row) {
  const config = JSON.parse(r.config_json);
  return {
    id: r.id as string,
    name: r.name as string,
    version: r.version as number,
    active: !!r.active,
    config: campaignConfig.parse(
      !Object.keys(config).length && r.name === "Mobile"
        ? preset("Mobile")
        : config,
    ),
  };
}
export function campaigns(db: DB, inactive = false) {
  return (
    db
      .prepare(
        "SELECT * FROM campaigns WHERE active=1 OR ?=1 ORDER BY name='Mobile' DESC,name, id",
      )
      .all(Number(inactive)) as Row[]
  ).map(campaign);
}
export function saveCampaign(db: DB, input: unknown, id?: string) {
  const old = id ? campaign(one(db, "campaigns", id)) : undefined;
  let item;
  if (old) {
    const patch = campaignSchema
      .partial()
      .extend({ expectedVersion: version })
      .parse(input);
    if (old.version !== patch.expectedVersion) throw conflict();
    item = { ...old, ...patch };
  } else item = campaignSchema.parse(input);
  const key = id ?? randomUUID();
  if (
    campaigns(db, true).some(
      (c) => c.id !== key && c.name.toLowerCase() === item.name.toLowerCase(),
    )
  )
    throw new Problem(409, "Campaign name already used");
  db.prepare(
    "INSERT INTO campaigns(id,name,config_json,active,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,config_json=excluded.config_json,active=excluded.active,version=campaigns.version+1,updated_at=excluded.updated_at",
  ).run(
    key,
    item.name,
    JSON.stringify(item.config),
    Number(item.active),
    now(),
  );
  db.prepare(
    "UPDATE matches SET stale_at=? WHERE campaign_id=? AND stale_at IS NULL",
  ).run(now(), key);
  return campaign(one(db, "campaigns", key));
}
