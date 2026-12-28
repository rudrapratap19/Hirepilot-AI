import { health } from "@hp/shared";
import "./style.css";
export const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T;
const host = "http://127.0.0.1:4317";
export async function api(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
  key: string = crypto.randomUUID(),
) {
  const { token } = await chrome.storage.session.get("token");
  const headers: Record<string, string> = { Authorization: "Bearer " + token };
  if (body !== undefined) {
    headers["Content-Type"] =
      typeof body === "string" ? "text/csv" : "application/json";
    headers["Idempotency-Key"] = key;
  }
  const r = await fetch(host + "/api/v1/" + path, {
    headers,
    method,
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const data = await r.json();
  if (!r.ok)
    throw Object.assign(Error(data.error), {
      existing: data.existing,
      status: r.status,
    });
  return data;
}
export async function connect() {
  const output = $("state");
  try {
    health.parse(
      await (
        await fetch(host + "/health", { signal: AbortSignal.timeout(2000) })
      ).json(),
    );
    if (!(await chrome.storage.session.get("token")).token) {
      output.textContent = "Pair in Settings";
      return false;
    }
    const session = await api("session");
    output.textContent = session.demo
      ? "Connected · Demo"
      : "Connected · Personal";
    return true;
  } catch (e: any) {
    output.textContent =
      e.status === 401
        ? "Pairing rejected"
        : e.status === 403
          ? "Check extension origin"
          : "Local server offline";
    return false;
  }
}
export async function download(name: string) {
  const { token } = await chrome.storage.session.get("token");
  const response = await fetch(
    host + "/api/v1/exports/" + name.toLowerCase() + ".csv",
    { headers: { Authorization: "Bearer " + token } },
  );
  if (!response.ok) throw Error("Check pairing and retry the export");
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = "HirePilot-" + name + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
