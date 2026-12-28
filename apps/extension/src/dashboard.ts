import { deleteControl } from "./views/integrations";
import { outreach } from "./views/outreach";
import { inputTime, reminders } from "./views/reminders";
import { settingsView, suggestAI } from "./views/assist";
import { editor, el, type Row } from "./ui";
import { profileView, campaignsView } from "./views/setup";
import { today } from "./views/today";
import { matchPanel, filters, review, pack } from "./views/jobs";
import { $, api, connect } from "./client";
import { minor, transitions } from "@hp/shared";
const notice = $("notice"),
  search = $<HTMLInputElement>("search");
let page = "Jobs",
  records: Row[] = [],
  companies: Row[] = [],
  apps: Row[] = [],
  campaigns: Row[] = [];
const sections = [
  "Today",
  "Jobs",
  "Companies",
  "Contacts",
  "Import",
  "Outreach",
  "Drafts",
  "Profile",
  "Campaigns",
  "Settings",
];
const path = () => page.toLowerCase();
function attempt(run: () => unknown) {
  return async () => {
    notice.replaceChildren();
    try {
      await run();
    } catch (e: any) {
      notice.textContent =
        e.message === "Failed to fetch"
          ? "Check your local server and retry"
          : e.message;
      if (e.existing)
        button(
          "View existing record",
          async () => {
            const id = e.existing;
            await show(page, id);
          },
          notice,
        );
      else if (e.status === 409) button("Refresh", () => show(page), notice);
    }
  };
}
function button(
  label: string,
  run: () => unknown,
  parent: HTMLElement = editor,
) {
  const b = el("button", label, parent);
  b.type = "button";
  b.onclick = attempt(run);
  return b;
}
async function all(table: string) {
  const items: Row[] = [];
  let cursor = "";
  do {
    const result = await api(
      table + "?limit=100" + (cursor ? "&cursor=" + cursor : ""),
    );
    items.push(...result.items);
    cursor = result.next;
  } while (cursor);
  return items;
}
function company(id: string) {
  return companies.find((c) => c.id === id)?.name;
}
function list() {
  const root = $("list");
  root.replaceChildren();
  for (const r of records) {
    const stage = r.stage;
    const sub = [
      company(r.company_id),
      r.role,
      r.domain,
      r.email_normalized,
      r.location,
      r.status,
      stage,
      r.eligibility === "ineligible"
        ? "Ineligible"
        : r.score != null
          ? r.score + "/100 · " + r.eligibility
          : r.state,
      r.suppressed ? "Opted out" : "",
    ]
      .filter(Boolean)
      .join(" · ");
    if (
      page !== "Jobs" &&
      ![r.title, r.name, sub]
        .join(" ")
        .toLowerCase()
        .includes(search.value.toLowerCase())
    )
      continue;
    const b = button(
      r.title || r.name,
      () => (page === "Jobs" ? openJob(r.id) : edit(r)),
      root,
    );
    el("small", sub, b);
    b.className = "record";
  }
  if (!root.children.length) el("p", "No matching records", root);
}
function edit(r: Row = {}, result?: Row) {
  editor.replaceChildren();
  const singular =
    page === "Jobs" ? "job" : page === "Contacts" ? "contact" : "company";
  el("h2", r.id ? "Edit " + singular : "New " + singular);
  if (page === "Jobs" && r.id) {
    if (r.status === "open")
      button("Confirm still open", async () => {
        await api("jobs/" + r.id, { status: "open" }, "PATCH");
        await show("Jobs", r.id);
      });
    if (r.verified_at)
      el(
        "small",
        "Last verified " +
          new Date(r.verified_at).toLocaleDateString("en-IN", {
            timeZone: "Asia/Kolkata",
          }),
      );
    if (result) matchPanel({ ...r, campaignId: active() }, result, view);
  }
  if (r.id && ["Contacts", "Jobs"].includes(page))
    button("Start outreach", () =>
      show("Outreach", page === "Jobs" ? "new::" + r.id : "new:" + r.id),
    );
  const form = el("form");
  function field(
    name: string,
    label: string,
    opts: string[] | string = "text",
    required = false,
    value = r[name],
  ) {
    const l = el("label", label, form);
    const node = Array.isArray(opts)
      ? el("select", "", l)
      : opts === "area"
        ? el("textarea", "", l)
        : el("input", "", l);
    node.name = name;
    node.required = required;
    if (node instanceof HTMLSelectElement) {
      if (!required || name === "company_id")
        node.add(new Option("Choose…", ""));
      for (const item of opts)
        node.add(
          new Option(name === "company_id" ? company(item) : item, item),
        );
    } else if (node instanceof HTMLInputElement) {
      node.type = String(opts);
      if (opts === "checkbox") node.checked = !!value;
    }
    if (value != null && opts !== "checkbox") node.value = String(value);
    return node;
  }
  if (page !== "Companies")
    field(
      "company_id",
      "Company",
      companies.map((c) => c.id),
      page === "Jobs",
    );
  if (page === "Jobs") {
    if (!companies.length)
      button("Add a company first", () => show("Companies", "new"));
    field("title", "Job title", "text", true);
    field("source_url", "Opening URL", "url", true);
    field(
      "source_kind",
      "Source",
      ["manual", "official", "referral", "permitted_feed"],
      true,
    );
    field(
      "employment_type",
      "Type",
      ["unknown", "intern", "fulltime", "contract"],
      true,
    );
    field("location", "Location");
    field("work_mode", "Work mode", ["unknown", "onsite", "remote", "hybrid"]);
    for (const k of ["min", "max"])
      field(
        "pay_" + k + "_minor",
        k === "min" ? "Minimum pay" : "Maximum pay",
        "text",
        false,
        r["pay_" + k + "_minor"] == null
          ? ""
          : (r["pay_" + k + "_minor"] / 100).toFixed(2),
      );
    field("currency", "Currency", "text", true, r.currency || "INR");
    field("pay_period", "Period", ["unknown", "month", "year", "hour"], true);
    field("posted_at", "Posted", "date", false, r.posted_at?.slice(0, 10));
    field("jd_text", "Summary", "area");
    review(
      form,
      r,
      campaigns.find((c) => c.id === active()),
    );
    if (r.id)
      field(
        "status",
        "Opening status",
        ["unverified", "open", "closed", "expired"],
        true,
      );
  } else {
    field("name", "Name", "text", true);
    if (page === "Companies") {
      field("domain", "Verified domain");
      field("website_url", "Website", "url");
      field("industry", "Industry");
      field("notes", "Notes", "area");
    } else {
      field("role", "Role");
      field("email_normalized", "Email", "email");
      field("linkedin_url", "LinkedIn profile", "url");
      field("evidence_note", "Evidence", "area");
      field(
        "verified",
        "Email verified",
        "checkbox",
        false,
        r.email_verified_at,
      );
      field("suppressed", "Opted out", "checkbox").disabled = !!r.suppressed;
    }
    field("source_url", "Source URL", "url");
    field("confirmSimilar", "Reviewed similar names", "checkbox");
  }
  const submit = el("button", "Save " + singular, form);
  let last = "",
    key = crypto.randomUUID();
  form.onsubmit = (e) => {
    e.preventDefault();
    void attempt(async () => {
      const body: Row = {};
      for (const x of Array.from(form.elements)) {
        if (
          !(
            x instanceof HTMLInputElement ||
            x instanceof HTMLTextAreaElement ||
            x instanceof HTMLSelectElement
          ) ||
          x.disabled
        )
          continue;
        const v = x.value.trim();
        body[x.name] =
          x instanceof HTMLInputElement && x.type === "checkbox"
            ? x.checked
            : x.name === "jd_text"
              ? v
              : !v
                ? null
                : x.name.endsWith("_minor")
                  ? minor(v)
                  : x.name === "posted_at"
                    ? new Date(v).toISOString()
                    : v;
      }
      if (page === "Jobs") {
        pack(body);
        if (r.id && r.jd_text !== body.jd_text)
          notice.textContent = "Summary changed. Review requirements again.";
      }
      if (body.status === r.status) delete body.status;
      if (last !== JSON.stringify(body)) {
        last = JSON.stringify(body);
        key = crypto.randomUUID();
      }
      submit.disabled = true;
      try {
        const saved = await api(
          path() + (r.id ? "/" + r.id : ""),
          body,
          r.id ? "PATCH" : "POST",
          key,
        );
        await show(page, saved.id);
        notice.textContent =
          page === "Jobs" && r.id && r.jd_text !== body.jd_text
            ? "Summary changed. Review requirements and verify the opening again."
            : "Saved " + singular;
      } finally {
        submit.disabled = false;
      }
    })();
  };
  if (r.id && ["Contacts", "Jobs"].includes(page))
    deleteControl(page === "Jobs" ? "job" : "contact", r.id, editor, view);
  if (page === "Jobs" && r.id) {
    application(r);
    const suggestions = el("details");
    el("summary", "Optional AI review · saved job", suggestions);
    const params = { jobId: r.id, campaignId: active() || undefined };
    suggestAI("extract_job", params, suggestions, view, async (result) => {
      if ((await api("jobs/" + r.id)).updated_at !== result.jobUpdatedAt)
        throw Error("Job changed. Refresh first.");
      if (
        !confirm(
          "Replace the two skills fields with these suggestions for review?",
        )
      )
        return;
      for (const key of ["required", "preferred"])
        (form.elements.namedItem("req_" + key) as HTMLInputElement).value =
          result[key].map((v: Row) => v.name).join(", ");
      (form.elements.namedItem("req_reviewed") as HTMLInputElement).checked =
        false;
      form.querySelector("details")!.open = true;
    });
    suggestAI("map_evidence", params, suggestions, view);
  }
}
function application(job: Row) {
  const a = apps.find((v) => v.job_id === job.id);
  el("h2", "Application" + (a ? " · " + a.status : ""));
  if (!a) {
    if (!campaigns.length) {
      el(
        "p",
        "Set up a campaign before tracking applications. Demo mode includes Mobile.",
      );
      button("Set up campaign", () => show("Campaigns", job.id));
      return;
    }
    const select = el("select");
    campaigns.forEach((c) => select.add(new Option(c.name, c.id)));
    select.value = active();
    button("Track application", async () => {
      await api("applications", { jobId: job.id, campaignId: select.value });
      await show("Jobs", job.id);
    });
    return;
  }
  el(
    "p",
    "Tracked under " +
      (allCampaigns.find((c) => c.id === a.campaign_id)?.name ??
        "Archived campaign"),
  );
  for (const item of a.history)
    el(
      "p",
      new Date(item.created_at).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
      }) +
        " · " +
        JSON.parse(item.payload_json).to,
    );
  deleteControl("application", a.id, editor, view);
  if (a.status === "interview") {
    const at = inputTime(editor, "interviewAt", "Interview time", 48 * 3600000);
    button("Schedule interview preparation", async () => {
      await api("applications/" + a.id + "/interview", { at: at() });
      await show("Today");
    });
  }
  for (const status of transitions[a.status])
    button("Mark " + status, async () => {
      if (!confirm("Confirm application stage “" + status + "”?")) return;
      await api(
        "applications/" + a.id + "/status",
        { status, expectedVersion: a.version },
        "PATCH",
      );
      await show("Jobs", job.id);
    });
}
function upload() {
  editor.replaceChildren();
  el("h2", "Review contacts before importing");
  el("p", "UTF-8 CSV · 500 contacts · 1 MiB · Preview expires in 10 minutes");
  el("code", "name,company_domain,role,email,linkedin_url,source_url");
  const file = el("input");
  file.type = "file";
  file.accept = ".csv";
  const preview = button("Preview CSV", async () => {
    const f = file.files?.[0];
    if (!f || f.size > 1048576) throw Error("Choose a CSV up to 1 MiB");
    output.replaceChildren();
    const result = await api(
      "contacts/import/preview",
      new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer()),
    );
    const picks: HTMLInputElement[] = [];
    for (const row of result.rows) {
      const l = el(
        "label",
        [
          row.row,
          row.status,
          row.name,
          row.email,
          row.role,
          row.company,
          row.profile,
          row.reason,
        ]
          .filter(Boolean)
          .join(" · "),
        output,
      );
      const check = el("input", "", l);
      check.type = "checkbox";
      check.value = row.row;
      check.disabled = !row.selectable;
      check.checked = row.selectable;
      picks.push(check);
    }
    const key = crypto.randomUUID();
    button(
      "Import selected",
      async () => {
        const rows = picks.filter((p) => p.checked).map((p) => Number(p.value));
        if (!rows.length) throw Error("Select a valid row");
        const done = await api(
          "contacts/import/commit",
          { token: result.token, rows },
          "POST",
          key,
        );
        await show("Contacts");
        notice.textContent =
          done.inserted +
          " contacts imported · " +
          (result.rows.length - done.inserted) +
          " skipped";
      },
      output,
    );
  });
  const output = el("div");
  file.onchange = () => {
    output.replaceChildren();
    preview.disabled = false;
  };
}

const picker = $<HTMLSelectElement>("campaign");
let allCampaigns: Row[] = [],
  mode = "",
  run = 0,
  request = 0,
  selection = 0,
  selectedId = "";
const active = () => picker.value;
const view = {
  button,
  show,
  select: async (id: string) => chrome.storage.local.set({ [mode]: id }),
};
async function openJob(id: string) {
  const seq = ++selection,
    current = run;
  const [job, applications, result] = await Promise.all([
    api("jobs/" + id),
    api("applications?job_id=" + id),
    active() ? api("jobs/" + id + "/match?campaignId=" + active()) : undefined,
  ]);
  if (current !== run || seq !== selection) return;
  selectedId = id;
  apps = applications.items;
  edit(job, result);
}
let filterValues: () => string[][] = () => [];
async function jobList(cursor = "", focus?: string) {
  const seq = ++request,
    current = run;
  selection++;
  const params = new URLSearchParams(filterValues());
  if (active()) params.set("campaignId", active());
  if (search.value.trim()) params.set("q", search.value.trim());
  if (cursor) params.set("cursor", cursor);
  const data = await api("jobs?" + params);
  if (seq !== request || current !== run) return;
  records = cursor ? [...records, ...data.items] : data.items;
  list();
  if (data.next) button("More jobs", () => jobList(data.next), $("list"));
  if (focus === "new" || (!focus && !records.length)) {
    selectedId = "";
    edit();
  } else if (!cursor) await openJob(focus || records[0].id);
}
async function show(section: string, id?: string) {
  const current = ++run;
  notice.replaceChildren();
  const paired = await connect();
  if (current !== run) return;
  $("work").hidden = true;
  if (!paired) section = "Settings";
  page = section;
  selectedId = "";
  $("pair").hidden = section !== "Settings";
  for (const b of $("nav").children)
    b.classList.toggle("active", b.textContent === page);
  document.getElementById("extras")?.remove();
  if (section === "Settings") {
    if (paired) {
      const extras = el("section", "", $("pair"));
      extras.id = "extras";
      await settingsView(extras, view);
    }
    editor.replaceChildren();
    $("list").replaceChildren();
    records = [];
    companies = [];
    apps = [];
    return;
  }
  mode = $("state").textContent?.includes("Demo")
    ? "demoCampaign"
    : "personalCampaign";
  const [result, stored] = await Promise.all([
    api("campaigns?includeInactive=true"),
    chrome.storage.local.get(mode),
  ]);
  if (current !== run) return;
  allCampaigns = result.items;
  campaigns = allCampaigns.filter((c) => c.active);
  picker.replaceChildren();
  campaigns.forEach((c) => picker.add(new Option(c.name, c.id)));
  if (campaigns.some((c) => c.id === stored[mode]))
    picker.value = String(stored[mode]);
  else if (active()) await view.select(active());
  else await chrome.storage.local.remove(mode);
  picker.hidden = !active() || !["Jobs", "Today", "Outreach"].includes(page);
  $("title").textContent = page;
  const single = [
    "Today",
    "Import",
    "Profile",
    "Campaigns",
    "Outreach",
    "Drafts",
  ].includes(page);
  $("columns").classList.toggle("single", single);
  $("add").hidden = single;
  editor.replaceChildren();
  $("list").replaceChildren();
  $("filters").replaceChildren();
  search.value = "";
  if (section === "Today") {
    const data = await api(
      "dashboard" + (active() ? "?campaignId=" + active() : ""),
    );
    const items = await all("tasks");
    if (current === run) {
      today(data, active(), view);
      reminders(items, view);
    }
  } else if (section === "Outreach" || section === "Drafts") {
    await outreach(view, all, active(), id, section === "Drafts");
  } else if (section === "Profile") {
    const state = await api("profile");
    if (current === run) profileView(state, view);
  } else if (section === "Campaigns") campaignsView(allCampaigns, view, id);
  else if (section === "Import") upload();
  else {
    const [rows, orgs] = await Promise.all([
      section === "Jobs" ? [] : all(path()),
      section === "Companies" ? [] : all("companies"),
    ]);
    if (current !== run) return;
    companies = orgs;
    records = rows;
    $("add").textContent =
      page === "Jobs"
        ? "+ Add job"
        : page === "Contacts"
          ? "+ Add contact"
          : "+ Add company";
    if (section === "Jobs") {
      filterValues = filters(
        $("filters"),
        attempt(() => jobList()),
      );
      await jobList("", id);
    } else {
      list();
      edit(
        id === "new" ? {} : (records.find((r) => r.id === id) ?? records[0]),
      );
    }
  }
  if (current === run) $("work").hidden = false;
}
picker.onchange = attempt(async () => {
  await view.select(active());
  await show(page, selectedId || undefined);
});
for (const name of sections) button(name, () => show(name), $("nav"));
const destination = new URLSearchParams(location.search);
if (location.search) history.replaceState(null, "", location.pathname);
const target = destination.get("view") ?? "Today";
const jobTarget = destination.get("job") ?? "";
const start = () =>
  show(
    ["Jobs", "Contacts", "Today"].includes(target) ? target : "Today",
    destination.get("action") === "new"
      ? "new"
      : target === "Jobs" && /^[a-f0-9-]{36}$/.test(jobTarget)
        ? jobTarget
        : undefined,
  );
$("settings").onsubmit = (e) => {
  e.preventDefault();
  void attempt(async () => {
    const input = $<HTMLInputElement>("token");
    await chrome.storage.session.set({ token: input.value.trim() });
    input.value = "";
    await start();
  })();
};
$("clear").onclick = attempt(async () => {
  await chrome.storage.session.clear();
  location.reload();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && changes.token?.oldValue) location.reload();
});
$("retry").onclick = attempt(start);
search.oninput = attempt(() => (page === "Jobs" ? jobList() : list()));
$("add").onclick = () => {
  selection++;
  request++;
  selectedId = "";
  edit();
};
void attempt(start)();
