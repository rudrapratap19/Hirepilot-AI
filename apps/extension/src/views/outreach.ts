import { gmailPanel } from "./integrations";
import { api } from "../client";
import { el, field, type View, type Row } from "../ui";
import { inputTime, ist } from "./reminders";
import { suggestAI } from "./assist";

type Load = (name: string) => Promise<Row[]>;
export async function outreach(
  view: View,
  load: Load,
  campaignId: string,
  focus = "",
  drafts = false,
) {
  const root = el("div");
  const { button, show } = view;
  if (drafts) {
    const rows = await load("drafts");
    if (!root.isConnected) return;
    if (!rows.length)
      el("p", "Start a conversation in Outreach to generate a draft.", root);
    for (const d of rows) {
      button(
        d.name +
          " · " +
          d.channel +
          " · " +
          d.kind +
          " · " +
          d.status +
          " · v" +
          d.revision,
        () => show("Outreach", d.thread_id + ":" + d.id),
        root,
      ).className = "record";
    }
    return;
  }
  if (focus && !focus.startsWith("new:")) {
    const [id, draftId] = focus.split(":");
    const [t, list] = await Promise.all([
      api("threads/" + id),
      api("drafts?limit=100&threadId=" + id),
    ]);
    if (!root.isConnected) return;
    button("All conversations", () => show("Outreach"), root).className =
      "secondary";
    el("h2", t.contact.name + " · " + t.channel + " · " + t.status, root);
    el(
      "p",
      [
        t.campaign,
        t.job?.title ?? "General networking",
        t.channel === "email"
          ? t.contact.email_normalized
          : t.contact.linkedin_url,
      ]
        .filter(Boolean)
        .join(" · "),
      root,
    );
    if (t.warning) el("p", t.warning, root);
    const choices: HTMLInputElement[] = [];
    if (t.evidence.length) {
      const panel = el("details", "", root);
      el("summary", "Verified evidence · select up to two", panel);
      for (const c of t.evidence) {
        const node = field(
          panel,
          "claim",
          c.claimText,
          choices.length < 2,
          "checkbox",
        ) as HTMLInputElement;
        node.value = c.id;
        choices.push(node);
      }
    }
    if (t.kind && !t.contact.suppressed && !t.warning)
      button(
        "Create " + t.kind.replaceAll("_", " ") + " draft",
        async () => {
          const d = await api("drafts", {
            threadId: id,
            kind: t.kind,
            claimIds: choices.filter((c) => c.checked).map((c) => c.value),
          });
          await show("Outreach", id + ":" + d.id);
        },
        root,
      );
    for (const d of list.items)
      button(
        d.kind + " · " + d.status + " · v" + d.revision,
        () => show("Outreach", id + ":" + d.id),
        root,
      ).className = "secondary";
    if (draftId) {
      const draft = await api("drafts/" + draftId);
      if (!root.isConnected || draft.thread_id !== t.id) return;
      compose(root, view, t, draft);
    }
    el("h2", "Manual activity", root);
    el(
      "p",
      "Only confirm actions you observed. Nothing is sent by this extension.",
      root,
    );
    const observed = inputTime(root, "observed", "Actual time");
    const note = field(
      root,
      "note",
      "External message summary or correction reason",
      "",
    );
    for (const type of [
      ...t.actions,
      ...(t.events.length ? ["status_corrected"] : []),
    ]) {
      const label =
        type === "status_corrected"
          ? "Undo last event"
          : type.endsWith("_sent")
            ? "Record external " + type.replaceAll("_", " ")
            : "Confirm " + type.replaceAll("_", " ");
      button(
        label,
        async () => {
          if (!confirm("Record " + type + " for " + t.contact.name + "?"))
            return;
          await api("threads/" + id + "/events", {
            expectedVersion: t.version,
            eventType: type,
            observedAt: observed(),
            note: note.value.trim() || undefined,
          });
          await show("Outreach", id);
        },
        root,
      );
    }
    el("h2", "History", root);
    for (const e of t.events) {
      const payload = JSON.parse(e.payload_json);
      el(
        "p",
        [
          ist(e.observed_at ?? e.created_at),
          e.event_type,
          e.corrected_by ? "corrected" : "",
          payload.note,
        ]
          .filter(Boolean)
          .join(" · "),
        root,
      );
    }
    return;
  }
  const [contacts, jobs, threads] = await Promise.all([
    load("contacts"),
    load("jobs"),
    api("threads"),
  ]);
  if (!root.isConnected) return;
  const [, contactId, jobId] = focus.split(":");
  if (!contacts.length || !campaignId)
    el("p", "Add a contact and activate a campaign to begin.", root);
  else {
    const person = el("select", "", root);
    person.setAttribute("aria-label", "Recipient");
    for (const c of contacts)
      person.add(
        new Option(
          [c.name, c.role, c.email_normalized, c.suppressed ? "Stopped" : ""]
            .filter(Boolean)
            .join(" · "),
          c.id,
        ),
      );
    if (contactId) person.value = contactId;
    const job = el("select", "", root);
    job.setAttribute("aria-label", "Opportunity");
    job.add(new Option("General networking · no opening", ""));
    for (const j of jobs)
      job.add(new Option(j.title + " · " + j.company + " · " + j.status, j.id));
    if (jobId) job.value = jobId;
    const channel = field(root, "channel", "Channel", "linkedin", [
      "linkedin",
      "email",
    ]);
    const review = el("div", "", root);
    function clear() {
      review.replaceChildren();
    }
    person.onchange = job.onchange = channel.onchange = clear;
    button(
      "Review contact history",
      async () => {
        clear();
        const cid = person.value,
          jid = job.value,
          ch = channel.value;
        const h = await api("threads?contactId=" + cid);
        if (cid !== person.value || jid !== job.value || ch !== channel.value)
          return;
        const c = contacts.find((v) => v.id === cid)!;
        const j = jobs.find((v) => v.id === jid);
        if (j && c.company_id !== j.company_id)
          el(
            "p",
            "Company differs or is unknown. Check relevance before proceeding.",
            review,
          );
        if (c.suppressed) {
          el("p", "Contact opted out. Outreach is blocked.", review);
          return;
        }
        if (!h.items.length)
          el("p", "No previous conversations recorded.", review);
        for (const t of h.items)
          el(
            "p",
            [
              t.channel,
              t.status,
              t.title ?? "Networking",
              t.last_contact_at ? ist(t.last_contact_at) : "",
              t.outstanding + " open drafts",
            ]
              .filter(Boolean)
              .join(" · "),
            review,
          );
        button(
          "Reviewed · open conversation",
          async () => {
            const t = await api("threads", {
              contactId: cid,
              jobId: jid || null,
              campaignId,
              channel: ch,
              reviewedHistory: h.review,
            });
            await show("Outreach", t.id);
          },
          review,
        );
      },
      root,
    );
  }
  el("h2", "Conversations", root);
  for (const t of threads.items)
    button(
      [t.name, t.channel, t.title ?? "Networking", t.status].join(" · "),
      () => show("Outreach", t.id),
      root,
    ).className = "record";
}
function compose(root: HTMLElement, view: View, t: Row, d: Row) {
  const { button, show } = view;
  const box = el("section", "", root);
  box.className = "match";
  const url = "drafts/" + d.id;
  const reload = () => show("Outreach", t.id + ":" + d.id);
  const email = t.channel === "email";
  const locked = !["editable", "approved"].includes(d.status);
  el(
    "h2",
    "Revision " + d.revision + " · " + d.status + " · " + d.provider,
    box,
  );
  if (d.expires_at)
    el("p", "Approval expires " + ist(d.expires_at) + " IST", box);
  for (const c of JSON.parse(d.evidence_json))
    el("small", c.claimText + " · " + c.evidenceRef, box);
  for (const w of d.warnings) el("p", w, box);
  const subject = email ? field(box, "subject", "Subject", d.subject) : null;
  const body = el("textarea", "", box);
  body.value = d.body;
  body.rows = 8;
  body.setAttribute("aria-label", "Message");
  const length = el("small", "", box);
  const file = d.attachment_json ? JSON.parse(d.attachment_json) : null;
  const attachment = email
    ? field(box, "attachment", "Optional approved PDF filename", file?.name)
    : null;
  if (file)
    el(
      "small",
      file.name + " · " + file.size + " bytes · SHA256 " + file.digest,
      box,
    );
  const buttons: HTMLButtonElement[] = [];
  const revision = { expectedRevision: d.revision };
  const approved = { ...revision, approvedHash: d.approved_hash };
  function dirty() {
    return (
      body.value !== d.body ||
      (subject && subject.value !== d.subject) ||
      (attachment && attachment.value !== (file?.name ?? ""))
    );
  }
  function update() {
    length.textContent =
      body.value.length +
      " characters · " +
      (body.value.trim() ? body.value.trim().split(/\s+/).length : 0) +
      " words" +
      (dirty() ? " · Save before approval" : "");
    for (const b of buttons) b.disabled = !!dirty();
  }
  for (const node of [body, subject, attachment])
    if (node) {
      node.disabled = locked;
      node.oninput = update;
    }
  async function saveDraft(values: Row) {
    try {
      await api(
        url,
        { ...revision, attachment: attachment?.value || null, ...values },
        "PATCH",
      );
      await reload();
    } catch (e: any) {
      if (e.status === 409) {
        const latest = await api(url);
        el(
          "pre",
          "Server revision " + latest.revision + "\n" + latest.body,
          box,
        );
      }
      throw e;
    }
  }
  if (!locked) {
    button(
      "Save revision",
      () => saveDraft({ subject: subject?.value ?? null, body: body.value }),
      box,
    );
    for (const action of [
      "discard",
      d.status === "approved" ? "revoke" : "approve",
    ]) {
      if (action === "approve" && !d.valid) continue;
      buttons.push(
        button(
          action === "approve"
            ? "Approve exact revision"
            : action === "discard"
              ? "Discard"
              : "Revoke approval",
          async () => {
            if (
              !confirm(
                action +
                  " revision " +
                  d.revision +
                  " for " +
                  t.contact.name +
                  "?",
              )
            )
              return;
            const reason =
              action === "revoke"
                ? prompt("Reason for revoking approval")?.trim()
                : undefined;
            if (action === "revoke" && !reason) return;
            await api(url + "/" + action, { ...revision, reason });
            await reload();
          },
          box,
        ),
      );
    }
    if (d.status === "editable")
      buttons.push(
        suggestAI("draft_outreach", { draftId: d.id }, box, view, (r, id) => {
          if (dirty()) throw Error("Save or revert your unsaved changes first");
          return saveDraft({
            subject: r.subject,
            body: r.body,
            suggestionId: id,
          });
        }),
      );
    if (d.status === "approved" && d.valid) {
      buttons.push(
        button(
          "Copy approved message",
          async () => {
            const checked = await api(url + "/validate-copy", approved);
            await navigator.clipboard.writeText(checked.body);
            const key = crypto.randomUUID();
            const record = async () => {
              await api(url + "/copy-audit", approved, "POST", key);
              el("p", "Copied. Send status unchanged.", box);
            };
            try {
              await record();
            } catch {
              button("Retry copy audit only", record, box);
              throw Error("Copied but audit failed");
            }
          },
          box,
        ),
      );
      const when = inputTime(box, "sentAt", "Manual send time");
      buttons.push(
        button(
          "Confirm manually sent",
          async () => {
            if (
              !confirm(
                "Have you personally sent this message to " +
                  t.contact.name +
                  "?",
              )
            )
              return;
            const eventType =
              d.kind === "connection_note"
                ? "invitation_sent"
                : d.kind === "followup"
                  ? "followup_sent"
                  : "message_sent";
            await api("threads/" + t.id + "/events", {
              eventType,
              draftId: d.id,
              approvedHash: d.approved_hash,
              expectedVersion: t.version,
              observedAt: when(),
            });
            await show("Outreach", t.id);
          },
          box,
        ),
      );
    }
  }
  update();
  if (email)
    void gmailPanel(t, d, box, view, dirty, reload).catch(() =>
      el("p", "Check Google connection in Settings.", box),
    );
  const history = el("details", "", box);
  el("summary", "Previous versions", history);
  for (const r of d.revisions)
    el(
      "pre",
      "v" +
        r.revision +
        " · " +
        r.provider +
        "\n" +
        (r.subject ?? "") +
        "\n" +
        r.body,
      history,
    );
}
