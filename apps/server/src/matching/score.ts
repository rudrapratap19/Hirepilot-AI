import type { Claim, Config, Profile, Requirements } from "@hp/shared";
import type { Row } from "../db.js";
export function freshUntil(job: Row) {
  if (job.status !== "open" || !job.verified_at) return null;
  const india = 19800000,
    day = 86400000;
  return new Date(
    (Math.floor((Date.parse(job.verified_at) + india) / day) + 14) * day -
      india,
  ).toISOString();
}
export const band = (n: number) =>
  n >= 80 ? "Strong" : n >= 65 ? "Investigate" : "Defer";
type Part = { value: number; known: number; reason: string; ids: string[] };
function part(
  value: number | null,
  reason: string,
  ids: string[] = [],
  known = value === null ? 0 : 1,
): Part {
  return { value: value ?? 0.5, reason, ids, known };
}
export function evaluate(
  job: Row,
  r: Requirements,
  p: Profile,
  claims: Claim[],
  config: Config,
  date: string,
) {
  const aliases = new Map(config.aliases);
  const canon = (s: string) => aliases.get(s) ?? s;
  const verified = claims.filter((c) => c.verified);
  const missing: string[] = [],
    matched: string[] = [],
    excluded: string[] = [],
    questions: string[] = [];
  function coverage(required: string[], preferred: string[], domain = false) {
    const targets = new Map<string, number>();
    for (const skill of preferred) targets.set(canon(skill), 1);
    for (const skill of required) targets.set(canon(skill), 2);
    let total = 0,
      points = 0;
    const ids = new Set<string>(),
      hits: string[] = [],
      gaps: string[] = [];
    for (const [skill, w] of [...targets].sort()) {
      total += w;
      const evidence = verified.filter(
        (c) =>
          (!domain || ["project", "employment"].includes(c.kind)) &&
          c.tags.map(canon).includes(skill),
      );
      if (evidence.length) {
        points += w;
        hits.push(skill);
        matched.push(skill);
        evidence.forEach((c) => ids.add(c.id));
      } else {
        gaps.push(skill);
        missing.push(skill);
      }
    }
    if (!total)
      return part(
        null,
        domain ? "Add domain tags" : "Add required or preferred skills",
      );
    return part(
      points / total,
      [
        hits.length ? "Verified: " + hits.join(", ") : "",
        gaps.length ? "Missing evidence: " + gaps.join(", ") : "",
      ]
        .filter(Boolean)
        .join(" · "),
      [...ids],
      points / total,
    );
  }
  const checks: (boolean | null)[] = [];
  function gate(label: string, ok: boolean | null) {
    checks.push(ok);
    if (ok === false) excluded.push(label);
    if (ok === null) questions.push(label);
  }
  const check = (v: string) => (v === "unknown" ? null : v !== "excluded");
  if (!r.reviewed) gate("Review job requirements", null);
  else {
    if (r.years.length)
      gate(
        "Graduation years " + r.years.join(", "),
        p.graduationYear && p.educationEvidence
          ? r.years.includes(p.graduationYear)
          : null,
      );
    if (r.months)
      gate(
        "Minimum " + r.months + " professional months",
        p.experienceMonths != null && p.experienceEvidence
          ? p.experienceMonths >= r.months
          : null,
      );
    gate("Required seniority", check(r.seniority));
    gate("Work authorization", check(r.authorization));
  }
  const fit = part(
    checks.reduce<number>((sum, v) => sum + (v === null ? 0.5 : Number(v)), 0) /
      checks.length,
    [...excluded, ...questions].join(" · ") || "Reviewed requirements met",
    [],
    checks.filter((v) => v !== null).length / checks.length,
  );
  if (job.work_mode === "remote") {
    const india = r.reviewed ? check(r.india) : null;
    if (india === false) excluded.push("India excluded from remote role");
    if (india === null)
      questions.push("Confirm remote availability from India");
  }
  const status = excluded.length
    ? "ineligible"
    : questions.length
      ? "uncertain"
      : "eligible";
  const loc =
    !r.reviewed || (job.work_mode === "remote" && r.india === "unknown")
      ? null
      : job.work_mode === "remote" && r.india === "excluded"
        ? false
        : check(r.location);
  const location = part(
    loc === null ? null : Number(loc),
    loc === null
      ? "Check location and work mode"
      : loc
        ? "Location fits"
        : "Location preference missed",
  );
  const type = job.employment_type;
  const floor =
    type === "intern"
      ? (config.intern ?? p.intern)
      : type === "fulltime"
        ? (config.fulltime ?? p.fulltime)
        : null;
  let pay = part(null, "Check pay, currency and period");
  if (
    floor !== null &&
    job.currency === "INR" &&
    job.pay_period === (type === "intern" ? "month" : "year")
  ) {
    if (job.pay_min_minor != null && job.pay_min_minor >= floor)
      pay = part(1, "Meets compensation floor");
    else if (
      (job.pay_max_minor != null && job.pay_max_minor < floor) ||
      (job.pay_max_minor == null &&
        job.pay_min_minor != null &&
        job.pay_min_minor < floor)
    )
      pay = part(0, "Below preferred pay");
    else if (job.pay_min_minor != null)
      pay = part(null, "Range crosses preference");
  }
  const closed = ["closed", "expired"].includes(job.status);
  const until = freshUntil(job);
  const fresh = !!until && date < until;
  const freshness = part(
    closed ? 0 : fresh ? 1 : null,
    closed
      ? "Opening closed"
      : fresh
        ? "Verified within 14 days"
        : "Verify opening",
  );
  const components = {
    skills: coverage(r.required, r.preferred),
    fit,
    domain: coverage(r.domains, [], true),
    location,
    pay,
    freshness,
  };
  const parts = Object.entries(components).map(([name, c]) => {
    const weight = config.weights[name as keyof Config["weights"]];
    return { ...c, name, weight, points: c.value * weight };
  });
  const score = Math.round(parts.reduce((n, c) => n + c.points, 0));
  const confidence = Math.round(
    parts.reduce((n, c) => n + c.known * c.weight, 0),
  );
  const preferenceMiss =
    config.employment.length > 0 && !config.employment.includes(type);
  return {
    score,
    confidence,
    status,
    parts,
    matched,
    missing,
    excluded,
    questions,
    preferenceMiss,
    expires: fresh ? until : null,
    band: status === "eligible" && !closed ? band(score) : null,
    action: closed
      ? "Keep for history"
      : (excluded[0] ??
        questions[0] ??
        (!fresh
          ? "Verify opening"
          : preferenceMiss
            ? "Review employment preference"
            : score >= 80
              ? "Review for shortlist"
              : score >= 65
                ? "Investigate gaps"
                : "Defer")),
  };
}
