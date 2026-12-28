import { api, download } from "../client";
import { el, field, type Row, type View } from "../ui";
import { inputTime } from "./reminders";
const google = "integrations/google/",
  sheet = "integrations/sheets/";
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function poll(
  id: string,
  node: HTMLElement,
  view: View,
  reload: () => Promise<void>,
) {
  for (let n = 0; n < 36 && node.isConnected; n++) {
    const q = await api("queue/" + id);
    node.textContent = q.state + " · " + (q.error ?? "Waiting for Google");
    if (q.state === "done") {
      await reload();
      return;
    }
    if (!["ready", "running", "retry"].includes(q.state)) {
      node.textContent =
        q.state === "uncertain"
          ? "Check Google before retrying. The result is unknown."
          : "Operation stopped · " + (q.error ?? q.state);
      view.button("Review in Settings", () => view.show("Settings"), node);
      return;
    }
    await delay(Math.min(3500, 700 + n * 200));
  }
  node.textContent = "Still pending. Check Settings for updates.";
}
export async function connections(root: HTMLElement, view: View) {
  const { button, show } = view;
  const refresh = () => show("Settings");
  el("h2", "Downloads", root);
  for (const name of ["Applications", "Outreach"])
    button("Export " + name + " CSV", () => download(name), root);
  const g = await api(google + "status");
  if (!root.isConnected) return;
  el("h2", "Google connections", root);
  el(
    "p",
    g.reauth
      ? "Reconnect to continue"
      : g.label
        ? "Connected · " + g.label + " · " + g.connected.join(", ")
        : "Local mode · Google is disconnected",
    root,
  );
  if (!g.enabled.length) {
    el(
      "small",
      "Optional setup is in docs/google-setup.md. CSV works offline.",
      root,
    );
    return;
  }
  const picks = g.enabled.map((name: string) =>
    field(
      root,
      name,
      name === "gmail"
        ? "Gmail · create drafts only"
        : "Sheets · app-created workbook",
      g.connected.includes(name),
      "checkbox",
    ),
  );
  el(
    "small",
    "Google grants broader compose access. HirePilot never sends messages. Connecting also verifies account identity.",
    root,
  );
  button(
    "Connect selected services",
    async () => {
      const features = picks
        .filter((n: HTMLInputElement) => n.checked)
        .map((n: HTMLInputElement) => n.name);
      if (!features.length) throw Error("Choose a service first");
      const attempt = await api(google + "connect", { features });
      if (new URL(attempt.url).origin !== "https://accounts.google.com")
        throw Error("Unexpected consent page");
      await chrome.tabs.create({ url: attempt.url });
      const notice = el("p", "Waiting for consent…", root);
      for (let n = 0; n < 185 && root.isConnected; n++) {
        await delay(1000);
        const result = await api(google + "connect/" + attempt.id);
        if (result.state === "connected") {
          await refresh();
          return;
        }
        if (result.state !== "pending") {
          notice.textContent =
            "Consent " + result.state + ". Verify the account and try again.";
          return;
        }
      }
    },
    root,
  );
  if (g.label || g.reauth)
    button(
      "Disconnect Google",
      async () => {
        if (
          !confirm(
            "Remove the local grant for both services? Existing Gmail drafts and Sheets will remain.",
          )
        )
          return;
        const result = await api(google + "disconnect", {});
        if (!result.revoked)
          alert(
            "Local access removed. Review the grant in your Google account.",
          );
        await refresh();
      },
      root,
    );
  if (!g.connected.includes("sheets")) {
    const status = await api(sheet + "status");
    if (status.hasManagedRows)
      el(
        "small",
        "Previously synced Sheet rows remain in Google until you reconnect and sync.",
        root,
      );
    return;
  }
  const { book, fields, pending, pendingRemoval } = await api(sheet + "status");
  el("h2", "Private tracker", root);
  const preview = el("details", "", root);
  el("summary", "Review the fields shared with Sheets", preview);
  for (const [tab, cols] of Object.entries(fields))
    el("p", tab + " · " + (cols as string[]).join(", "), preview);
  if (book) {
    const link = el("a", "Open workbook", root);
    link.href =
      "https://docs.google.com/spreadsheets/d/" +
      encodeURIComponent(book.id) +
      "/edit";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    el(
      "p",
      book.synced
        ? "Last sync " +
            book.synced +
            " · " +
            book.inserted +
            " added · " +
            book.updated +
            " changed · " +
            book.removed +
            " cleared"
        : "Created · first sync pending",
      root,
    );
    if (pendingRemoval > 0)
      el(
        "small",
        pendingRemoval +
          " deleted local record(s) will be cleared on the next sync",
        root,
      );
    if (pending) el("small", "Local changes pending", root);
  }
  const start = button(
    book ? "Sync now" : "Create private workbook",
    async () => {
      preview.open = true;
      if (
        !confirm(
          book
            ? "Upload the listed fields including contact names? Local records replace managed values."
            : "Create a private workbook with five managed tabs?",
        )
      )
        return;
      start.disabled = true;
      try {
        const q = await api(sheet + (book ? "sync" : "initialize"), {});
        await poll(q.id, el("p", "Queued", root), view, refresh);
      } finally {
        start.disabled = false;
      }
    },
    root,
  );
}
export function reconcileButtons(q: Row, root: HTMLElement, view: View) {
  if (!q.operation || !["uncertain", "failed", "cancelled"].includes(q.state))
    return;
  el("small", q.operation + " · " + q.created_at, root);
  for (const decision of q.operation === "sync"
    ? ["absent"]
    : ["exists", "absent"]) {
    view.button(
      q.operation === "sync"
        ? "Dismiss failed sync"
        : decision === "exists"
          ? "I found it in Google"
          : "Confirmed absent",
      async () => {
        if (
          !confirm(
            "Only continue after checking the remote account. This does not retry the operation.",
          )
        )
          return;
        const bookId =
          q.operation === "initialize" && decision === "exists"
            ? prompt("Workbook ID from its Google Sheets URL")?.trim()
            : undefined;
        await api("queue/" + q.id + "/reconcile", { decision, bookId });
        await view.show("Settings");
      },
      root,
    );
  }
}
export async function gmailPanel(
  t: Row,
  d: Row,
  root: HTMLElement,
  view: View,
  dirty: () => unknown,
  reload: () => Promise<void>,
) {
  const { button, show } = view;
  const op = await api("drafts/" + d.id + "/operation");
  if (!root.isConnected) return;
  if (d.status === "gmail_created") {
    const link = el("a", "Review in Gmail Drafts", root);
    link.href = "https://mail.google.com/mail/u/0/#drafts";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    el(
      "p",
      "Review the correct account. Creation does not record a send. Local changes cannot remove this Gmail draft.",
      root,
    );
    const when = inputTime(root, "gmailTime", "Actual send time");
    const edits = field(
      root,
      "edits",
      "Describe changes made in Gmail, if any",
      "",
    );
    button(
      "Confirm sent in Gmail",
      async () => {
        if (!confirm("Did you personally send this email?")) return;
        await api("threads/" + t.id + "/events", {
          eventType: d.kind === "followup" ? "followup_sent" : "message_sent",
          expectedVersion: t.version,
          observedAt: when(),
          draftId: d.id,
          approvedHash: d.approved_hash,
          note: edits.value.trim() || "Confirmed unchanged in Gmail",
        });
        await show("Outreach", t.id);
      },
      root,
    );
    return;
  }
  const q = op.operation;
  if (q && q.state !== "cancelled") {
    if (["ready", "running", "retry"].includes(q.state))
      await poll(q.id, el("p", "Checking Gmail draft…", root), view, reload);
    else
      el(
        "p",
        "Gmail · " +
          q.state +
          " · " +
          (q.last_error_code ?? "Review in Settings"),
        root,
      );
    return;
  }
  if (d.status !== "approved" || !d.valid || !op.connected) return;
  const create = button(
    "Create Gmail draft",
    async () => {
      if (dirty()) throw Error("Save and approve changes first");
      if (
        !confirm(
          "Upload this exact email and any reviewed PDF to Gmail Drafts for " +
            t.contact.email_normalized +
            "?",
        )
      )
        return;
      create.disabled = true;
      try {
        const queued = await api("drafts/" + d.id + "/gmail", {
          expectedRevision: d.revision,
          approvedHash: d.approved_hash,
        });
        await poll(queued.id, el("p", "Queued", root), view, reload);
      } finally {
        create.disabled = false;
      }
    },
    root,
  );
}
export function deleteControl(
  scope: string,
  id: string,
  root: HTMLElement,
  view: View,
) {
  view.button(
    "Preview deletion · " + scope,
    async () => {
      const b = await api("privacy/delete/preview", { scope, id });
      const summary = Object.entries(b.counts)
        .map(([k, n]) => k + " · " + n)
        .join("\n");
      if (
        !confirm(
          "Permanently delete " +
            scope +
            " " +
            b.label +
            "?\n" +
            summary +
            "\n" +
            b.warning,
        )
      )
        return;
      await api("privacy/delete", { scope, id, token: b.token, confirm: true });
      await view.show("Today");
    },
    root,
  ).className = "secondary";
}
