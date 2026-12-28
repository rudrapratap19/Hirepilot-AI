import { api } from "../client";
import { el, field, type Row, type View } from "../ui";
export const ist = (v: string) =>
  new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
export function inputTime(
  node: HTMLElement,
  name: string,
  label: string,
  offset = 0,
) {
  const d = new Date(Date.now() + 19800000 + offset).toISOString().slice(0, 19);
  const input = field(
    node,
    name,
    label + " (IST)",
    d,
    "datetime-local",
  ) as HTMLInputElement;
  input.step = "1";
  return () => new Date(input.value + "+05:30").toISOString();
}
export function reminders(items: Row[], view: View) {
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  for (const group of ["Overdue", "Today", "Upcoming"]) {
    const rows = items.filter(
      (t) =>
        (Date.parse(t.due_at) <= Date.now()
          ? "Overdue"
          : new Date(Date.parse(t.due_at) + 19800000)
                .toISOString()
                .slice(0, 10) === today
            ? "Today"
            : "Upcoming") === group,
    );
    if (!rows.length) continue;
    el("h2", group + " · " + rows.length);
    for (const t of rows) {
      const panel = el("div");
      panel.className = "match";
      el(
        "p",
        [t.type, t.name, t.channel, t.title, ist(t.due_at) + " IST"]
          .filter(Boolean)
          .join(" · "),
        panel,
      );
      if (t.thread_id)
        view.button(
          "Review conversation",
          () => view.show("Outreach", t.thread_id),
          panel,
        );
      const due = inputTime(panel, "snooze", "Snooze until", 86400000);
      for (const action of ["complete", "snooze"])
        view.button(
          action === "complete" ? "Complete reminder" : "Snooze",
          async () => {
            await api("tasks/" + t.id + "/" + action, {
              expectedVersion: t.version,
              dueAt: action === "snooze" ? due() : undefined,
            });
            await view.show("Today");
          },
          panel,
        );
    }
  }
}
