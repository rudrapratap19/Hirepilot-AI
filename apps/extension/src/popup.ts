import { $, connect, api } from "./client";
const actions = document.createElement("div");
$("state").after(actions);
function open(path = "") {
  return chrome.tabs.create({
    url: chrome.runtime.getURL("dashboard.html" + path),
  });
}
$("open").onclick = () => open();
async function refresh() {
  actions.replaceChildren();
  if (!(await connect())) return;
  const mode = $("state").textContent?.includes("Demo")
    ? "demoCampaign"
    : "personalCampaign";
  const stored = await chrome.storage.local.get(mode);
  const { items } = await api("campaigns");
  const campaign =
    items.find((c: { id: string }) => c.id === stored[mode]) ?? items[0];
  const data = await api(
    "dashboard" + (campaign ? "?campaignId=" + campaign.id : ""),
  );
  const line = document.createElement("p");
  line.textContent =
    data.outreach.due +
    " due · " +
    data.top.length +
    " top picks · " +
    data.review.length +
    " in review";
  actions.append(line);
  for (const [name, view] of [
    ["Add job", "Jobs"],
    ["Add contact", "Contacts"],
  ]) {
    const b = document.createElement("button");
    b.textContent = name;
    b.onclick = () => open("?view=" + view + "&action=new");
    actions.append(b);
  }
}
$("retry").onclick = refresh;
void refresh();
