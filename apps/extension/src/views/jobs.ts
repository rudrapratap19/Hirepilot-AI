import { el, field, split, read, type View, type Row } from "../ui";
import { api } from "../client";
import { requirements, suggest, transitions } from "@hp/shared";
export function review(form: HTMLFormElement, job: Row, campaign?: Row) {
  const r = requirements.parse(JSON.parse(job.requirements_json ?? "{}"));
  const box = el("details", "", form);
  el("summary", "Matching requirements", box);
  el(
    "p",
    "Use comma-separated lists. After review, blank years or months mean no restriction. A changed summary needs a fresh review.",
    box,
  );
  const words = campaign?.config;
  if (words) {
    const terms = suggest([job.title, job.jd_text].join(" "), [
      ...words.skills,
      ...words.keywords,
      ...words.aliases.map((v: string[]) => v[0]),
    ]);
    if (terms.length)
      el("p", "Check these terms from the listing: " + terms.join(", "), box);
  }
  for (const [key, label] of Object.entries({
    required: "Required skills",
    preferred: "Preferred skills",
    domains: "Project domains",
    years: "Allowed graduation years",
    months: "Minimum professional months",
    note: "Source note",
  })) {
    field(
      box,
      "req_" + key,
      label,
      r[key as keyof typeof r],
      key === "months" ? "number" : "text",
    );
  }
  for (const [key, label] of Object.entries({
    seniority: "Mandatory seniority",
    authorization: "Work authorization",
    india: "Remote from India",
    location: "Location preference",
  })) {
    field(box, "req_" + key, label, r[key as keyof typeof r], [
      "unknown",
      "met",
      "excluded",
      "unrestricted",
    ]);
  }
  field(
    box,
    "req_reviewed",
    "I reviewed these requirements",
    r.reviewed,
    "checkbox",
  );
}
export function pack(body: Row) {
  const r: Row = {};
  for (const key of Object.keys(body))
    if (key.startsWith("req_")) {
      r[key.slice(4)] = body[key];
      delete body[key];
    }
  for (const k of ["required", "preferred", "domains", "years"])
    r[k] = split(r[k] ?? "");
  r.years = r.years.map(Number);
  r.months = r.months == null ? null : Number(r.months);
  r.note ??= "";
  body.requirements = r;
}
export function matchPanel(job: Row, data: Row, view: View) {
  const box = el("div");
  box.className = "match";
  el(
    "h2",
    "Match · " +
      (data.state === "current"
        ? data.status === "ineligible"
          ? "Ineligible"
          : data.score + "/100"
        : data.state === "stale"
          ? "Out of date"
          : "Not scored"),
    box,
  );
  if (data.state === "current") {
    el(
      "p",
      [data.status, data.band, data.confidence + "% confidence", data.action]
        .filter(Boolean)
        .join(" · "),
      box,
    );
    if (data.preferenceMiss) el("p", "Outside preferred employment types", box);
    for (const msg of data.excluded) el("p", "Exclusion · " + msg, box);
    for (const msg of data.questions) el("p", "Verify · " + msg, box);
    const detail = el("details", "", box);
    el("summary", "Score breakdown and supporting evidence", detail);
    for (const p of data.parts)
      el(
        "p",
        p.name +
          " · " +
          Number(p.points.toFixed(2)) +
          "/" +
          p.weight +
          " — " +
          p.reason,
        detail,
      );
    for (const c of data.evidence) el("p", c.text + " · " + c.ref, detail);
    el(
      "small",
      "Confidence measures evidence coverage. Scores prioritize review.",
      detail,
    );
  }
  view.button(
    data.state === "missing" ? "Match" : "Recalculate",
    async () => {
      await api("jobs/" + job.id + "/match", { campaignId: job.campaignId });
      await view.show("Jobs", job.id);
    },
    box,
  );
}
export function filters(parent: HTMLElement, update: () => void) {
  const box = el("details", "", parent);
  el("summary", "Filter and sort", box);
  const form = el("form", "", box);
  form.onsubmit = (e) => e.preventDefault();
  for (const [key, label, options] of [
    ["employment_type", "Type", ["intern", "fulltime", "contract", "unknown"]],
    ["work_mode", "Work mode", ["remote", "hybrid", "onsite", "unknown"]],
    ["status", "Verification", ["open", "unverified", "closed", "expired"]],
    ["pay_period", "Pay period", ["month", "year", "hour", "unknown"]],
    ["stage", "Application stage", Object.keys(transitions)],
    ["eligibility", "Eligibility", ["eligible", "uncertain", "ineligible"]],
    ["state", "Match", ["current", "missing", "stale"]],
    ["sort", "Order", ["score", "id"]],
  ] as const) {
    const control = field(form, "filter_" + key, label, "", [
      "",
      ...options,
    ]) as HTMLSelectElement;
    control.options[0].text = "Any";
  }
  field(form, "filter_location", "Location", "");
  field(form, "filter_minScore", "Minimum score", "", "number");
  form.onchange = update;
  const clear = el("button", "Reset filters", form);
  clear.type = "button";
  clear.onclick = () => {
    form.reset();
    update();
  };
  return () =>
    Object.entries(read(form))
      .filter(([, v]) => v != null)
      .map(([k, v]) => [k.slice(7), String(v)]);
}
