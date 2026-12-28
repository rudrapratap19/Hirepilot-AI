import { stringify } from "csv-stringify/sync";
import { type DB, type Row, now } from "../db.js";
const queries = {
  Jobs: "SELECT j.id job_id,c.name company,title,location,employment_type,currency,pay_min_minor,pay_max_minor,pay_period,j.source_url,verified_at,status,j.updated_at FROM jobs j JOIN companies c ON c.id=j.company_id",
  Applications:
    "SELECT a.id application_id,j.id job_id,c.name company,j.title role,p.name campaign,CASE WHEN m.id IS NOT NULL AND coalesce(json_extract(m.detail_json,'$.expires'),'9999')>@time THEN m.score END match_score,a.status,a.applied_at,a.resume_variant,j.currency,j.pay_min_minor,j.pay_max_minor,j.pay_period,(SELECT min(due_at) FROM tasks WHERE application_id=a.id AND status='pending') next_task_utc,a.updated_at FROM applications a JOIN jobs j ON j.id=a.job_id JOIN companies c ON c.id=j.company_id JOIN campaigns p ON p.id=a.campaign_id LEFT JOIN matches m ON m.job_id=j.id AND m.campaign_id=a.campaign_id AND m.stale_at IS NULL",
  Outreach:
    "SELECT t.id thread_id,co.name company,c.name contact_name,c.role,t.channel,p.name campaign,t.status,t.last_contact_at,(SELECT min(due_at) FROM tasks WHERE thread_id=t.id AND status='pending') next_task_utc,t.followup_count,t.updated_at FROM threads t JOIN contacts c ON c.id=t.contact_id JOIN campaigns p ON p.id=t.campaign_id LEFT JOIN jobs j ON j.id=t.job_id LEFT JOIN companies co ON co.id=coalesce(j.company_id,c.company_id)",
  Followups:
    "SELECT id task_id,thread_id,application_id,type,due_at,status FROM tasks",
  Dashboard:
    "SELECT c.id campaign_id,c.name campaign,(SELECT count(*) FROM applications WHERE campaign_id=c.id AND applied_at IS NOT NULL) applied,(SELECT count(*) FROM threads WHERE campaign_id=c.id AND status='replied') replied,(SELECT count(*) FROM applications WHERE campaign_id=c.id AND status='interview') interviews,(SELECT count(*) FROM applications WHERE campaign_id=c.id AND status='offer') offers FROM campaigns c",
};
export type Tab = keyof typeof queries;
export const tabs = Object.keys(queries) as Tab[];
export type Grid = string[][];
function exportCell(key: string, value: string) {
  if (key === "source_url") {
    const url = URL.parse(value);
    return url && ["https:", "http:"].includes(url.protocol)
      ? url.origin + url.pathname
      : "";
  }
  if (key === "resume_variant" && /[\\/]/.test(value)) return "";
  return value;
}
export function project(db: DB, tab: Tab): Grid {
  const query = db.prepare(queries[tab] + " ORDER BY 1");
  const names = query.columns().map((c) => c.name);
  const rows = query.all(
    ...(tab === "Applications" ? [{ time: now() }] : []),
  ) as Row[];
  return [
    names,
    ...rows.map((r) => names.map((k) => exportCell(k, String(r[k] ?? "")))),
  ];
}
export const snapshot = (db: DB) =>
  db.transaction(
    () =>
      Object.fromEntries(tabs.map((t) => [t, project(db, t)])) as Record<
        Tab,
        Grid
      >,
  )();
export function csv(db: DB, tab: "Applications" | "Outreach") {
  const rows = project(db, tab);
  const safe = rows.map((row) =>
    row.map((cell) => (/^\s*[=+\-@\t\r\n]/u.test(cell) ? "'" + cell : cell)),
  );
  return stringify(safe, {
    bom: true,
    quoted: true,
    record_delimiter: "windows",
  });
}
