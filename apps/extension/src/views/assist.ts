import { connections, reconcileButtons } from "./integrations";
import { api } from "../client";
import { el, field, read, type Row, type View } from "../ui";
export function suggestAI(
  task: string,
  body: Row,
  box: HTMLElement,
  view: View,
  apply?: (r: Row, id: string) => unknown,
) {
  const label =
    task === "extract_job"
      ? "Suggest requirements"
      : task === "map_evidence"
        ? "Review evidence"
        : "Suggest draft";
  const panel = el("div", "", box);
  const start = view.button(
    label,
    async () => {
      start.disabled = true;
      try {
        result.textContent = "Preparing suggestion…";
        const input = { task, ...body };
        const preview = await api("ai/preview", input);
        if (
          preview.cloud &&
          !confirm(
            "Send this minimized input to Gemini " +
              preview.model +
              "? Review for private information.\n" +
              JSON.stringify(preview.payload, null, 2),
          )
        ) {
          result.textContent = "Cancelled";
          return;
        }
        const { id } = await api("ai/requests", {
          ...input,
          consentHash: preview.consentHash,
        });
        for (let n = 0; n < 260 && box.isConnected; n++) {
          const response = await api("ai/requests/" + id);
          if (!box.isConnected) return;
          if (response.state === "pending") {
            await new Promise((resolve) => setTimeout(resolve, 500));
            continue;
          }
          result.replaceChildren();
          if (response.state === "interrupted") {
            result.textContent =
              "Context changed or request interrupted. Retry.";
            return;
          }
          const r = response.result;
          el(
            "strong",
            response.state === "fallback"
              ? "Offline · " + r.reason
              : response.provider + " · " + response.model,
            result,
          );
          if (task === "draft_outreach") {
            el("p", r.subject ?? "", result);
            el("pre", r.body, result);
            for (const warning of r.warnings) el("small", warning, result);
          } else if (task === "extract_job") {
            for (const k of ["required", "preferred"])
              for (const item of r[k])
                el("p", k + " · " + item.name + " — " + item.excerpt, result);
            for (const note of r.uncertainties) el("p", note, result);
          } else {
            for (const m of r.supported)
              el(
                "p",
                m.requirement +
                  " · " +
                  preview.payload.claims.find((c: Row) => c.id === m.claimId)
                    ?.text,
                result,
              );
            el(
              "p",
              "Missing evidence · " + (r.missing.join(", ") || "None reported"),
              result,
            );
          }
          if (apply && response.state === "done")
            view.button("Apply suggestion", () => apply(r, id), result);
          return;
        }
        result.textContent = "Request timed out. Review the local draft.";
      } finally {
        start.disabled = false;
      }
    },
    panel,
  );
  const result = el("div", "", panel);
  return start;
}
export async function settingsView(root: HTMLElement, view: View) {
  const [recovery, ai] = await Promise.all([api("recovery"), api("ai/status")]);
  if (!root.isConnected) return;
  await connections(root, view);
  el("h2", "Local recovery", root);
  el(
    "p",
    recovery.error ??
      (recovery.backup
        ? "Last encrypted backup · " + recovery.backup.at
        : "No successful backup recorded"),
    root,
  );
  el(
    "small",
    "Backups run on startup and the first hourly check of each new day. See docs/recovery.md for restore instructions.",
    root,
  );
  view.button(
    recovery.paused ? "Resume integrations" : "Pause integrations",
    async () => {
      await api("queue/control", { paused: !recovery.paused });
      await view.show("Settings");
    },
    root,
  );
  for (const q of recovery.work) {
    el("p", q.kind + " · " + q.state + " " + (q.last_error_code ?? ""), root);
    reconcileButtons(q, root, view);
    if (["ready", "retry"].includes(q.state))
      view.button(
        "Cancel waiting work",
        async () => {
          await api("queue/" + q.id + "/cancel", {});
          await view.show("Settings");
        },
        root,
      );
  }
  el("h2", "Writing assistance", root);
  el(
    "p",
    "Templates work offline. Gemini requires a protected key and explicit confirmation before sharing text. Cloud calls today · " +
      ai.calls,
    root,
  );
  if (!ai.allowCloud)
    el(
      "small",
      "Cloud disabled on this server. Local templates and Ollama remain available.",
      root,
    );
  const f = el("form", "", root),
    o = ai.options;
  field(f, "provider", "Provider", o.provider, [
    "template",
    "ollama",
    "gemini",
  ]);
  field(f, "model", "Model name", o.model);
  field(f, "cloud", "Allow Gemini for reviewed requests", o.cloud, "checkbox");
  field(f, "limit", "Daily cloud calls (0–100)", o.limit, "number");
  field(f, "timeout", "Provider timeout in ms", o.timeout, "number");
  view.button(
    "Save AI settings",
    async () => {
      const cfg = read(f);
      await api("ai/settings", { ...cfg, model: cfg.model ?? "" }, "PATCH");
      await view.show("Settings");
    },
    f,
  );
  view.button(
    "Check local models",
    async () => {
      const { items } = await api("ai/models");
      el(
        "p",
        items.join(", ") ||
          "No local models detected. Templates remain available.",
        root,
      );
    },
    root,
  );
  view.button(
    "Clear AI cache",
    async () => {
      await api("ai/clear", {});
      el("p", "Cleared saved suggestions.", root);
    },
    root,
  );
}
