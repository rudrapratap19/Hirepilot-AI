import { el, type Row, type View } from "../ui";
export function today(data: Row, active: string, view: View) {
  const { button, show } = view;
  const counts = data.counts;
  const metrics = el("div");
  metrics.className = "metrics";
  for (const [name, value] of [
    ["All jobs", counts.jobs],
    ["Verified openings", counts.verified],
    ["To verify", counts.verification],
    ["Current matches", counts.matched],
    ["Shortlisted", counts.shortlisted],
    ["Applied to date", counts.applied],
  ]) {
    const cell = el("div", "", metrics);
    el("small", name, cell);
    el("strong", String(value), cell);
  }
  el(
    "p",
    "Opening counts cover all jobs. Matches and application counts follow your selected campaign.",
  );
  button(data.outreach.drafts + " editable drafts", () => show("Drafts"));
  button(data.outreach.sent + " confirmed messages", () => show("Outreach"));
  el(
    "small",
    "Outreach and reminders include all campaigns. Local reminders resume when the app reopens.",
  );
  if (!data.hasProfile || !data.verifiedClaims)
    button(
      data.hasProfile ? "Add verified evidence" : "Create your profile",
      () => show("Profile"),
    );
  if (!active) button("Choose a campaign preset", () => show("Campaigns"));
  if (!counts.jobs)
    button("Add your first company", () => show("Companies", "new"));
  el("h2", "Top opportunities");
  if (!data.top.length)
    el(
      "p",
      "No eligible open matches at 65 or above yet. Review an opening and run Match.",
    );
  for (const r of data.top) {
    const b = button(r.title + " · " + r.company, () => show("Jobs", r.id));
    b.className = "record";
    el(
      "small",
      r.score + "/100 · " + r.confidence + "% confidence · " + r.action,
      b,
    );
  }
  el("h2", "Review queue · " + counts.stale + " stale matches");
  if (!data.review.length) el("p", "No pending job reviews.");
  for (const r of data.review) {
    const b = button(r.title + " · " + r.company, () => show("Jobs", r.id));
    b.className = "record";
    el(
      "small",
      r.needs_verify
        ? "Verify opening"
        : r.state === "missing"
          ? "Run match"
          : r.state === "stale"
            ? "Recalculate"
            : r.action,
      b,
    );
  }
}
