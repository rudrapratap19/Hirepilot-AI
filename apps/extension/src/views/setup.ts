import { api } from "../client";
import { el, field, read, split, type Row, type View } from "../ui";
import { weights, preset, minor } from "@hp/shared";
function money(data: Row) {
  for (const k of ["intern", "fulltime"])
    data[k] = data[k] ? minor(data[k]) : null;
}
function pay(form: HTMLElement, d: Row) {
  field(
    form,
    "intern",
    "Internship · ₹ per month",
    d.intern == null ? "" : d.intern / 100,
  );
  field(
    form,
    "fulltime",
    "Full-time · ₹ per year",
    d.fulltime == null ? "" : d.fulltime / 100,
  );
}
export function profileView(state: Row, { button, show }: View) {
  const p = state.profile ?? { intern: 2000000, fulltime: 80000000 };
  el("h2", "Personal details");
  el(
    "p",
    "Enter confirmed facts only. Leave unknown dates and experience blank. Graduation and experience checks require a supporting reference.",
  );
  const form = el("form");
  for (const [key, label, kind] of [
    ["displayName", "Display name"],
    ["degree", "Degree"],
    ["institution", "Institution"],
    ["graduationMonth", "Graduation month (1–12)", "number"],
    ["graduationYear", "Graduation year", "number"],
    ["educationEvidence", "Graduation evidence reference"],
    ["experienceMonths", "Professional months", "number"],
    ["experienceEvidence", "Experience evidence reference"],
    ["location", "Location"],
    ["relocation", "Open to relocation", "checkbox"],
    ["workPreferences", "Work preferences"],
    ["internAvailability", "Internship availability"],
    ["fullTimeStart", "Confirmed full-time start", "date"],
    ["portfolio", "Portfolio URL", "url"],
  ])
    field(form, key, label, p[key], kind);
  pay(form, p);
  button(
    "Save profile",
    async () => {
      const profile = read(form);
      money(profile);
      await api("profile", { profile, expectedVersion: state.version }, "PUT");
      await show("Profile");
    },
    form,
  );
  if (!state.profile) return;
  el("h2", "Evidence library");
  el(
    "p",
    "Use comma-separated tags. Editing a claim clears verification until you review it again.",
  );
  function claim(c: Row = {}) {
    const box = el("details");
    box.open = !c.id;
    el(
      "summary",
      c.id
        ? (c.verified ? "Verified · " : "Needs review · ") + c.claimText
        : "Add evidence",
      box,
    );
    const f = el("form", "", box);
    field(f, "claimText", "Claim", c.claimText);
    field(f, "evidenceRef", "Evidence reference", c.evidenceRef);
    field(f, "kind", "Evidence type", c.kind, [
      "skill",
      "project",
      "employment",
      "education",
      "general",
    ]);
    field(f, "tags", "Skill or domain tags", c.tags);
    field(f, "verified", "I verified this evidence", c.verified, "checkbox");
    const key = crypto.randomUUID();
    button(
      c.id ? "Update claim" : "Add claim",
      async () => {
        const body = read(f);
        body.tags = split(body.tags ?? "");
        await api(
          "profile/claims" + (c.id ? "/" + c.id : ""),
          { ...body, expectedVersion: state.version },
          c.id ? "PATCH" : "POST",
          key,
        );
        await show("Profile");
      },
      f,
    );
  }
  state.claims.forEach(claim);
  claim();
}
export function campaignsView(
  items: Row[],
  { button, show, select }: View,
  jobId?: string,
) {
  el(
    "p",
    "Choose a preset or edit a saved campaign. Separate lists with commas. Leave compensation blank to inherit profile preferences.",
  );
  const box = el("div");
  function render(item: Row) {
    box.replaceChildren();
    const config = item.config;
    el("h2", item.id ? "Edit " + item.name : "New campaign", box);
    const f = el("form", "", box);
    field(f, "name", "Campaign name", item.name);
    field(f, "active", "Active", item.active, "checkbox");
    field(f, "keywords", "Role keywords", config.keywords);
    field(f, "skills", "Preferred skills", config.skills);
    field(
      f,
      "employment",
      "Types (intern, fulltime, contract)",
      config.employment,
    );
    field(
      f,
      "aliases",
      "Aliases (alias=canonical)",
      config.aliases.map((a: string[]) => a.join("=")),
    );
    pay(f, config);
    for (const k of Object.keys(weights))
      field(f, "weight_" + k, k + " weight (%)", config.weights[k], "number");
    const key = crypto.randomUUID();
    button(
      "Save campaign",
      async () => {
        const data = read(f);
        money(data);
        const value = {
          name: data.name,
          active: data.active,
          expectedVersion: item.version,
          config: {
            intern: data.intern,
            fulltime: data.fulltime,
            keywords: split(data.keywords ?? ""),
            skills: split(data.skills ?? ""),
            employment: split(data.employment ?? ""),
            aliases: split(data.aliases ?? "").map((v) => v.split("=")),
            weights: Object.fromEntries(
              Object.keys(weights).map((k) => [k, data["weight_" + k]]),
            ),
          },
        };
        const saved = await api(
          "campaigns" + (item.id ? "/" + item.id : ""),
          value,
          item.id ? "PATCH" : "POST",
          key,
        );
        if (saved.active) await select(saved.id);
        await show(jobId ? "Jobs" : "Campaigns", jobId);
      },
      f,
    );
  }
  const choices = el("div");
  box.before(choices);
  for (const name of ["Mobile", "SDE", "Applied AI"]) {
    const existing = items.find(
      (i) => i.name.toLowerCase() === name.toLowerCase(),
    );
    if (!existing)
      button(
        "Set up " + name,
        () => render({ name, config: preset(name), active: true }),
        choices,
      );
  }
  for (const item of items)
    button(
      "Edit " + item.name + (item.active ? "" : " · inactive"),
      () => render(item),
      choices,
    );
  button(
    "Custom campaign",
    () =>
      render({
        name: "",
        config: { ...preset("Mobile"), keywords: [], skills: [] },
        active: true,
      }),
    choices,
  );
  render(
    items[0] ?? { name: "Mobile", config: preset("Mobile"), active: true },
  );
}
