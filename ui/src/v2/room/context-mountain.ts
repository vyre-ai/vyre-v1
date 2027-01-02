// What the model is reading in a chat: one shape over the messages, layered by part, and a row per part under it.
// Plain data in, a tree out. A part that was not measured is not there. A name the viewer may not open never arrives here.
import { h, type Child, type VNode } from "./vnode.ts";

export interface ContextItem { name: string; tokens?: number }
export interface ContextPart {
  id: string;
  name: string;
  /** tokens at each point of `messages`, oldest first */
  series: number[];
  items?: ContextItem[];
  /** a line said instead of items, where the parts inside cannot be listed */
  note?: string;
}
export interface ContextFold { /** index into the series where the older talk was folded */ at: number; words: string; /** tokens taken out of what the agent works from */ folded?: number }
export interface ContextMap {
  /** the message number at each point */
  messages: number[];
  /** bottom layer first */
  parts: ContextPart[];
  folds?: ContextFold[];
  /** how often the chat was tidied, the times before the first point included */
  tidied?: number;
  /** tokens of everything ever said and read here, folded parts included */
  total?: number;
}
/** What the person has open: part ids, and the fold point pressed. */
export interface ContextShown { open?: readonly string[]; fold?: number | undefined }

const WIDE = 300;
const TALL = 150;
export function tokens(n: number): string {
  if (n < 1000) return String(n);
  const k = Math.round(n / 1000);
  return k < 1000 ? `${k}k` : `${(k / 1000).toFixed(1).replace(/\.0$/, "")}M`;
}

/** Each value in whole thousands, so that what is shown adds up to the shown total: the largest remainders get the spare ones. */
export function rounded(values: readonly number[]): number[] {
  const whole = values.map((v) => Math.floor(v / 1000));
  let spare = Math.round(values.reduce((a, b) => a + b, 0) / 1000) - whole.reduce((a, b) => a + b, 0);
  const order = values.map((v, i) => [v % 1000, i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) if (spare-- > 0) whole[i] = (whole[i] ?? 0) + 1;
  return whole.map((k) => k * 1000);
}

/** A figure beside a part. Something too small to round to a thousand is not nothing. */
const size = (shown: number, real: number): string => (shown === 0 && real > 0 ? "under 1k" : tokens(shown));

/** A percent to one place, the only shape of number a tree may set on an element. */
const share = (of: number): string => `${(Math.min(Math.max(of, 0), 1) * 100).toFixed(1)}%`;
const x = (i: number, n: number): number => (n < 2 ? 0 : (i * WIDE) / (n - 1));

function layers(map: ContextMap, top: number, open: readonly string[]): VNode[] {
  const n = map.messages.length;
  const under = new Array<number>(n).fill(0);
  const y = (v: number): string => (TALL - (v / top) * TALL).toFixed(1);
  return map.parts.map((p, k) => {
    const low = under.slice();
    p.series.forEach((v, i) => (under[i] = (under[i] ?? 0) + v));
    const up = under.map((v, i) => `${i ? "L" : "M"}${x(i, n).toFixed(1)} ${y(v)}`).join("");
    const back = low.map((v, i) => `L${x(i, n).toFixed(1)} ${y(v)}`).reverse().join("");
    return h("path", { svg: true, cls: `cx-layer ${marks(map, p, k, open)}`, act: "ctx-part", data: { id: p.id }, attrs: { d: `${up}${back}Z` } });
  });
}

/** shade by place from the top, the part's own number for pointing, and whether it is open */
const marks = (map: ContextMap, p: ContextPart, k: number, open: readonly string[]): string => `cx-${map.parts.length - 1 - k} cx-p${k}${open.includes(p.id) ? " lit" : ""}`;
const totals = (map: ContextMap): number[] => map.messages.map((_, i) => map.parts.reduce((sum, p) => sum + (p.series[i] ?? 0), 0));

function chart(map: ContextMap, shown: ContextShown): VNode {
  const all = totals(map);
  const top = Math.max(...all, 1) * 1.12;
  const n = map.messages.length;
  const points = (map.folds ?? []).map((f, i) => {
    const before = all[f.at - 1] ?? all[f.at] ?? 0;
    return h("button", { cls: "cx-point" + (shown.fold === i ? " on" : ""), act: "ctx-fold", data: { id: String(i) }, vars: { "--cx-x": share(x(Math.max(f.at - 1, 0), n) / WIDE), "--cx-y": share(1 - before / top) }, attrs: { type: "button", "aria-label": `Older talk was folded at message ${map.messages[f.at]}`, "aria-expanded": String(shown.fold === i) } });
  });
  return h(
    "div",
    { cls: "cx-chart" },
    h("div", { cls: "cx-plot" }, h("svg", { svg: true, cls: "cx-svg", attrs: { viewBox: `0 0 ${WIDE} ${TALL}`, preserveAspectRatio: "none", role: "img", "aria-label": `Context over ${map.messages[n - 1]} messages, ${tokens(all[n - 1] ?? 0)} tokens now` } }, layers(map, top, shown.open ?? [])), points),
    h("div", { cls: "cx-axis" }, h("span", null, `Message ${map.messages[0]}`), h("span", null, `Now, ${map.messages[n - 1]}`)),
  );
}

/** The lines inside a part, which always add up to the part's own figure; sizes that cannot are left out. */
function insideLines(items: readonly ContextItem[], whole: number): Array<{ name: string; value: string }> {
  const sized = items.filter((i) => i.tokens !== undefined);
  const each = rounded(sized.map((i) => i.tokens ?? 0));
  const rest = whole - each.reduce((a, b) => a + b, 0);
  const fits = sized.length > 0 && rest >= 0;
  const lines = items.map((i) => ({ name: i.name, value: fits && i.tokens !== undefined ? size(each[sized.indexOf(i)] ?? 0, i.tokens) : "" }));
  return fits && rest > 0 ? [...lines, { name: "Everything else", value: tokens(rest) }] : lines;
}

function partRow(p: ContextPart, mark: string, now: number, open: boolean): Child[] {
  const real = p.series.at(-1) ?? 0;
  const more = p.items?.length || p.note;
  const inside = [h("span", { cls: "cx-key", attrs: { "aria-hidden": "true" } }), h("span", { cls: "cx-name" }, p.name), h("span", { cls: "cx-val" }, size(now, real))];
  const row = more
    ? h("button", { cls: `cx-row ${mark}`, act: "ctx-part", data: { id: p.id }, attrs: { type: "button", "aria-expanded": String(open) } }, inside, h("span", { cls: "cx-chev", attrs: { "aria-hidden": "true" } }, "\u203a"))
    : h("div", { cls: `cx-row ${mark}` }, inside);
  if (!open || !more) return [row];
  const lines = insideLines(p.items ?? [], now).map((l) => h("li", null, h("span", { cls: "cx-name" }, l.name), h("span", { cls: "cx-val" }, l.value)));
  return [row, h("div", { cls: "cx-in" }, p.note ? h("p", null, p.note) : null, lines.length ? h("ul", null, lines) : null)];
}

/** Roughly 500 words, what a person calls a page. */
const pages = (n: number): string => (n < 700 ? "under a page" : n < 1400 ? "about a page" : `about ${Math.round(n / 700).toLocaleString("en-US")} pages`);
const times = (n: number): string => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

/** "Tidied twice, about 180 pages folded", and a row per tidy-up that says what became of it when pressed. */
function tidyUps(map: ContextMap, shown: ContextShown, now: number): Child[] {
  const folds = map.folds ?? [];
  const n = map.tidied ?? folds.length;
  if (!n || map.total === undefined || map.total <= now) return [];
  return [
    h("p", { cls: "cx-tidied" }, `Tidied ${times(n)}, ${pages(map.total - now)} folded.`),
    ...folds.map((f, i) =>
      h("button", { cls: "cx-row cx-tidy", act: "ctx-fold", data: { id: String(i) }, attrs: { type: "button", "aria-expanded": String(shown.fold === i) } }, h("span", null), h("span", { cls: "cx-name" }, `At message ${map.messages[f.at]}`), h("span", { cls: "cx-val" }, f.folded === undefined ? "" : pages(f.folded)), h("span", { cls: "cx-chev", attrs: { "aria-hidden": "true" } }, "\u203a")),
    ).flatMap((row, i) => (shown.fold === i ? [row, h("p", { cls: "cx-said", attrs: { role: "status" } }, folds[i]!.words)] : [row])),
  ];
}

/** The card of one agent: what it works from in words, the shape, the pressed fold, then the parts from the top layer down. */
export function contextCard(who: string, map: ContextMap, shown: ContextShown = {}): VNode {
  const now = totals(map).at(-1) ?? 0;
  const each = rounded(map.parts.map((p) => p.series.at(-1) ?? 0));
  const open = shown.open ?? [];
  const whole = map.folds?.length && map.total !== undefined && map.total > now ? `This chat is ${tokens(map.total)} tokens long. ` : "";
  return h(
    "section",
    { cls: "in-card cx" + (map.parts.some((p) => open.includes(p.id)) ? " has-open" : "") },
    h("h3", null, who),
    h("p", { cls: "cx-works" }, whole, `${who} works from `, h("span", { cls: "in-num" }, tokens(now)), "."),
    // one reply is one point: nothing to draw a shape through yet
    map.messages.length > 1 ? chart(map, shown) : null,
    tidyUps(map, shown, now),
    h("div", { cls: "cx-parts" }, map.parts.map((p, k) => partRow(p, marks(map, p, k, open), each[k] ?? 0, open.includes(p.id))).reverse().flat()),
  );
}

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const count = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : undefined);
const text = (x: unknown): string => (typeof x === "string" ? x : "");

/** The shape as the server said it, read field by field. One whose lines do not fit its messages is left out whole. */
export function contextMapFrom(raw: unknown): ContextMap | undefined {
  const m = obj(raw);
  const messages = list(m["messages"]).flatMap((t) => (count(t) === undefined ? [] : [t as number]));
  const parts = list(m["parts"]).flatMap((x): ContextPart[] => {
    const p = obj(x);
    const series = list(p["series"]).flatMap((v) => (count(v) === undefined ? [] : [v as number]));
    const items = list(p["items"]).flatMap((y): ContextItem[] => {
      const name = text(obj(y)["name"]);
      const size = count(obj(y)["tokens"]);
      return name ? [{ name, ...(size === undefined ? {} : { tokens: size }) }] : [];
    });
    const id = text(p["id"]);
    const name = text(p["name"]);
    const note = text(p["note"]);
    return id && name && series.length === messages.length ? [{ id, name, series, ...(items.length ? { items } : {}), ...(note ? { note } : {}) }] : [];
  });
  const folds = list(m["folds"]).flatMap((x): ContextFold[] => {
    const at = count(obj(x)["at"]);
    const words = text(obj(x)["words"]);
    const folded = count(obj(x)["folded"]);
    return at !== undefined && at < messages.length && words ? [{ at, words, ...(folded === undefined ? {} : { folded }) }] : [];
  });
  const total = count(m["total"]);
  const tidied = count(m["tidied"]);
  return messages.length && parts.length ? { messages, parts, ...(folds.length ? { folds } : {}), ...(tidied === undefined ? {} : { tidied }), ...(total === undefined ? {} : { total }) } : undefined;
}
