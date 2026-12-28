import { $ } from "./client";
export type Row = Record<string, any>;
export const editor = $("editor");
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  parent: HTMLElement = editor,
) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}
export const split = (value: string) =>
  value
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
export function field(
  parent: HTMLElement,
  name: string,
  label: string,
  value: any,
  kind: string | string[] = "text",
) {
  const l = el("label", label, parent);
  const node = Array.isArray(kind) ? el("select", "", l) : el("input", "", l);
  node.name = name;
  if (node instanceof HTMLSelectElement) {
    for (const item of kind) node.add(new Option(item, item));
  } else {
    node.type = String(kind);
    if (kind === "checkbox") node.checked = !!value;
  }
  if (value != null && kind !== "checkbox")
    node.value = Array.isArray(value) ? value.join(", ") : String(value);
  return node;
}
export function read(form: HTMLFormElement) {
  const data: Row = {};
  for (const node of form.elements) {
    if (!(
      node instanceof HTMLInputElement || node instanceof HTMLSelectElement
    ))
      continue;
    data[node.name] =
      node instanceof HTMLInputElement && node.type === "checkbox"
        ? node.checked
        : node.type === "number"
          ? node.value === ""
            ? null
            : Number(node.value)
          : node.value.trim() || null;
  }
  return data;
}
export type Button = (
  name: string,
  run: () => unknown,
  parent?: HTMLElement,
) => HTMLButtonElement;
export type View = {
  button: Button;
  show: (section: string, id?: string) => Promise<void>;
  select: (id: string) => Promise<void>;
};
