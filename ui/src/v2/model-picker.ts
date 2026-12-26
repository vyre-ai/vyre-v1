// The list of models a person picks from, for any screen: the one in use first, a short list, the rest by company, and a search when there are many.
import { picksAWord } from "./keys.ts";
import { h } from "./room/vnode.ts";
import type { VNode } from "./room/vnode.ts";

export interface PickerModel { id: string; name: string; provider?: string; isDefault?: boolean }
export interface Picker {
  models: readonly PickerModel[];
  /** the id in use; empty when nothing is picked */
  current: string;
  /** ids this person used lately, newest first */
  recent: readonly string[];
  find: string;
  /** "All models" has been pressed */
  all: boolean;
  /** a choice of the screen's own, above every model ("The usual model") */
  extra?: { id: string; name: string };
}
export interface Row { id: string; name: string; on: boolean }
export interface Group { title: string; rows: Row[] }
export interface Arranged { search: boolean; top: Row[]; groups: Group[]; more: boolean }

/** More models than this get a search field and a short list. */
const PLAIN = 10;
const SHORT = 8;
const LATELY = 4;

const COMPANIES: Record<string, string> = { anthropic: "Anthropic", openai: "OpenAI", google: "Google", "x-ai": "xAI", xai: "xAI", "meta-llama": "Meta", mistralai: "Mistral", deepseek: "DeepSeek", openrouter: "OpenRouter", "z-ai": "Z.ai", qwen: "Qwen", moonshotai: "Moonshot" };

export function companyOf(m: PickerModel): string {
  const slash = m.id.indexOf("/");
  const key = (slash > 0 ? m.id.slice(0, slash) : (m.provider ?? "")).replace(/^~/, "").toLowerCase();
  if (COMPANIES[key]) return COMPANIES[key]!;
  // an account added by its own address is filed under the name the person gave it
  const word = key.replace(/^custom-/, "").replace(/^./, (c) => c.toUpperCase());
  return (key.startsWith("custom-") ? word.replace(/-/g, " ") : word) || "Other";
}

const matches = (words: string[], text: string): boolean => words.every((w) => text.toLowerCase().includes(w));
/** The version in a model's id: 5.6 in claude-opus-5-6, 4 in gpt-4o. A size (120b) or a date is not one. */
function versionOf(m: PickerModel): number {
  const found = /(?<![\d.])(\d{1,2})(?:[.-](\d{1,2}))?(?![\dbk])/i.exec(m.id);
  return found ? Number(found[1]) + Number(found[2] ?? 0) / 100 : 0;
}
const SMALL = /(?:^|[/_ .-])(?:mini|nano|lite|small|tiny|instant|haiku|flash-lite)(?:$|[_ .:-])/i;
const LARGE = /(?:^|[/_ .-])(?:opus|pro|max|large|ultra)(?:$|[_ .:-])/i;
const weight = (m: PickerModel): number => (SMALL.test(m.id) ? -1 : LARGE.test(m.id) ? 1 : 0);
const highestFirst = (a: PickerModel, b: PickerModel): number => versionOf(b) - versionOf(a) || b.name.localeCompare(a.name, "en", { numeric: true, sensitivity: "base" });
const bestFirst = (a: PickerModel, b: PickerModel): number => Number(SMALL.test(a.id)) - Number(SMALL.test(b.id)) || versionOf(b) - versionOf(a) || weight(b) - weight(a) || highestFirst(a, b);

/** The companies most people look for, in the order their best model is offered. */
const KNOWN = ["Anthropic", "OpenAI", "Google", "xAI", "DeepSeek", "Meta", "Mistral"];

/** Each company's best, then each company's second, and so on. */
function bestOfEach(models: readonly PickerModel[]): PickerModel[] {
  const rank = (title: string): number => (KNOWN.indexOf(title) + 1 || KNOWN.length + 1);
  const by = new Map<string, PickerModel[]>();
  for (const m of models) by.set(companyOf(m), [...(by.get(companyOf(m)) ?? []), m]);
  const lists = [...by].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, "en")).map(([, list]) => list.sort(bestFirst));
  const out: PickerModel[] = [];
  for (let i = 0; out.length < models.length; i++) for (const list of lists) if (list[i]) out.push(list[i]!);
  return out;
}

function byCompany(models: readonly PickerModel[], row: (m: PickerModel) => Row): Group[] {
  const groups = new Map<string, PickerModel[]>();
  for (const m of models) groups.set(companyOf(m), [...(groups.get(companyOf(m)) ?? []), m]);
  return [...groups].sort(([a], [b]) => a.localeCompare(b, "en")).map(([title, list]) => ({ title, rows: list.sort(highestFirst).map(row) }));
}

/** The one in use, then what was used lately, then the account's default. After that the account's own order when it names a default, else the best of each company. */
function preferred(p: Picker): PickerModel[] {
  const by = new Map(p.models.map((m) => [m.id, m]));
  const lately = p.recent.filter((id) => id !== p.current && by.has(id)).slice(0, LATELY);
  const named = p.models.filter((m) => m.isDefault).map((m) => m.id);
  const rest = named.length || p.models.length <= PLAIN ? [...by.keys()] : bestOfEach(p.models).map((m) => m.id);
  const ids = [p.current, ...lately, ...named, ...rest];
  return [...new Set(ids)].flatMap((id) => by.get(id) ?? []);
}

export function arrangeModels(p: Picker): Arranged {
  const named = new Map<string, number>();
  for (const m of p.models) named.set(m.name, (named.get(m.name) ?? 0) + 1);
  const row = (m: PickerModel): Row => ({ id: m.id, name: (named.get(m.name) ?? 0) > 1 ? `${m.name} (${companyOf(m)})` : m.name, on: m.id === p.current });
  const search = p.models.length > PLAIN;
  const words = search ? p.find.toLowerCase().split(/\s+/).filter(Boolean) : [];
  const extra = p.extra && matches(words, p.extra.name) ? [{ id: p.extra.id, name: p.extra.name, on: p.extra.id === p.current }] : [];
  if (words.length) {
    const found = p.models.filter((m) => matches(words, `${m.name} ${m.id} ${companyOf(m)}`));
    return { search, top: extra, groups: byCompany(found, row), more: false };
  }
  const ordered = preferred(p);
  if (!search) return { search, top: [...extra, ...ordered.map(row)], groups: [], more: false };
  const top = [...extra, ...ordered.slice(0, SHORT).map(row)];
  return { search, top, groups: p.all ? byCompany(ordered.slice(SHORT), row) : [], more: !p.all };
}

/** What a press does is the screen's own: an action for one that listens to data-act, or only data-* for one that does not. */
export interface Press { act?: string; data?: Record<string, string> }
export interface Presses {
  /** the search field's id, so a redraw keeps the cursor in it */
  findId: string;
  /** inside a menu the rows are menu items; in a page they are pressed buttons */
  menu: boolean;
  pick(id: string): Press;
  all: Press;
  /** the words on that row; "All models" unless the screen says otherwise */
  allWord?: string;
}

const tick = (): VNode =>
  h("svg", { svg: true, cls: "i", attrs: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "aria-hidden": "true" } }, h("path", { svg: true, attrs: { d: "M5 12l5 5 9-10" } }));

export function pickerView(p: Picker, on: Presses): VNode {
  const a = arrangeModels(p);
  const button = (r: Row): VNode => {
    const press = on.pick(r.id);
    const state: Record<string, string> = on.menu ? { role: "menuitemradio", "aria-checked": String(r.on) } : { "aria-pressed": String(r.on) };
    return h("button", { cls: "opt" + (r.on ? " on" : ""), ...(press.act ? { act: press.act } : {}), data: { ...press.data, pick: "" }, attrs: { type: "button", ...state } }, r.name, r.on ? tick() : null);
  };
  return h(
    "div",
    { cls: "v2-model-picker" },
    a.search ? h("input", { cls: "mp-find", attrs: { type: "text", id: on.findId, value: p.find, placeholder: "Search models", "aria-label": "Search models", autocomplete: "off" } }) : null,
    a.top.map(button),
    a.groups.map((g) => h("div", { cls: "mp-group", data: { key: g.title }, attrs: { role: "group", "aria-label": g.title } }, h("p", { cls: "mp-head" }, g.title), g.rows.map(button))),
    a.search && !a.top.length && !a.groups.length ? h("p", { cls: "mp-none", attrs: { role: "status" } }, "No model matches.") : null,
    a.more ? h("button", { cls: "opt mp-all", ...(on.all.act ? { act: on.all.act } : {}), ...(on.all.data ? { data: on.all.data } : {}), attrs: { type: "button", ...(on.menu ? { role: "menuitem" } : {}) } }, on.allWord ?? "All models") : null,
  );
}

/** Arrow keys between the field and the rows, and Enter in the field for the first match. True when the key was used. */
export function pickerKey(picker: Element, e: KeyboardEvent): boolean {
  const items = Array.from(picker.querySelectorAll<HTMLElement>("input, button"));
  const at = items.indexOf(e.target as HTMLElement);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    // from the button that opened the list, either arrow goes into it
    items[at < 0 ? 0 : Math.max(0, Math.min(items.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))]?.focus();
    return items.length > 0;
  }
  const field = e.target as HTMLInputElement;
  if (e.key !== "Enter" || at < 0 || field.tagName !== "INPUT" || picksAWord(e)) return false;
  if (field.value.trim()) picker.querySelector<HTMLElement>("button[data-pick]")?.click();
  return true;
}
