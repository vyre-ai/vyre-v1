// The Automations list as markup: one sentence each, grouped by the agent who keeps it. Every value from data goes through esc().
import { esc } from "../esc.ts";
import { faceSvg } from "../faces/draw.ts";
import type { Auto, Keeper, Suggestion } from "./queries.ts";

const DAY = 24 * 60 * 60 * 1000;
/** Rows a keeper shows before "N more". */
const FIRST = 4;
/** From this many the list has a search box. */
const FIND_FROM = 24;

const face = (seed: string, size: number): string => `<span class="v2-faces vf" aria-hidden="true">${faceSvg(seed, size, "idle")}</span>`;
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const on = (a: Auto): boolean => a.status === "on";
const stopped = (a: Auto): boolean => on(a) && a.last === "failed";
const missed = (a: Auto): boolean => on(a) && a.missed !== undefined;

/** What did not happen, in words; "" when all is well. */
const wrong = (a: Auto): string => {
  if (!on(a)) return "";
  const n = a.failedInRow ?? 0;
  const failed = n > 1 ? `Failed ${n} times in a row.` : stopped(a) ? "Stopped last time." : "";
  const m = a.missed;
  const late = !m ? "" : m.count === 0 ? `Cannot run: ${m.why}.` : `Missed ${m.count === 1 ? "once" : `${m.count} times`}: ${m.why}.`;
  return [failed, late].filter((s) => s !== "").map((s) => `<span class="am">${esc(s)}</span> `).join("");
};

/** The sentence at the top: how much happens by itself, and whether any of it stopped. */
export function headline(rows: readonly Auto[]): { say: string; sub: string } {
  const running = rows.filter(on);
  const say = running.length === 1 ? "1 thing happens by itself." : running.length === 0 ? "Nothing runs by itself right now." : `${running.length} things happen by themselves.`;
  const broke = running.filter(stopped).length;
  const late = running.filter(missed).length;
  const bad = [broke ? `${broke} stopped on the last run.` : "", late ? `${late} missed a planned time.` : ""].filter((s) => s !== "").join(" ");
  const sub = bad || (running.some((a) => a.last === "succeeded") ? "Nothing stopped on its last run." : "");
  return { say, sub };
}

/** Whose it is to look after: the agent the automation names, else its owner's Chief of Staff. */
export function keeperFor(a: Auto, keepers: readonly Keeper[]): Keeper | undefined {
    if (a.keeper !== undefined) return keepers.find((k) => k.id === a.keeper);
  const own = keepers.filter((k) => k.ownerId === a.ownerId);
  return own.find((k) => k.chief) ?? own.find((k) => k.assistant);
}

/** A keeper the person looking may not see (someone else\x27s private agent or assistant): said by whose it is. */
const hidden = (a: Auto, people: ReadonlyMap<string, string>): string => {
  const owner = people.get(a.ownerId);
  const what = a.keeper === undefined ? "Chief of Staff" : "agent";
  return owner ? `${owner}\u2019s ${what}` : `A private ${what}`;
};

/** The next 24 hours as ticks, or why there are none. */
const strip = (a: Auto, now: number): string => {
  const x = on(a) ? a.next.map((t) => (t - now) / DAY).filter((v) => v >= 0 && v <= 1) : [];
  if (x.length) return `<span class="tk" title="The next 24 hours">${x.map((v) => `<i style="left:${(v * 100).toFixed(1)}%"></i>`).join("")}</span>`;
  const word = !on(a) ? (a.status === "draft" ? "Not on yet" : "Off") : /^(Every|On)\b/.test(a.when) ? "Later" : /by hand|presses/.test(a.when) ? "When asked" : "When it happens";
  return `<span class="tk" data-none="1"><em>${word}</em></span>`;
};

const shown = (a: Auto): string => (a.does ? cap(a.does) : a.name);

const row = (a: Auto, now: number, menu: (a: Auto) => string): string => {
  const title = shown(a);
  const ai = a.usesAi ? '<span class="ai">Uses AI</span>' : "No AI, costs nothing.";
  /* two can do the same thing: the name a person gave it tells them apart */
  const named = a.name.trim().toLowerCase() === title.toLowerCase() ? "" : `<span class="nm">${esc(a.name)}</span>. `;
  return `<div class="rl" data-id="${esc(a.id)}"><button class="rw" data-a="open" data-id="${esc(a.id)}"><span class="tt"><b>${esc(title)}</b><em>${named}${esc(a.when)}. ${wrong(a)}${ai}</em></span>${strip(a, now)}</button>${menu(a)}</div>`;
};

type Shown = { keepers: readonly Keeper[]; people: ReadonlyMap<string, string>; open: ReadonlySet<string>; now: number; find: string; menu: (a: Auto) => string };

/** The rows under their keepers. While a name is searched for, every match shows. */
export function foundHtml(all: readonly Auto[], { keepers, people, open, now, find, menu }: Shown): string {
  const q = find.trim().toLowerCase();
  const rows = q ? all.filter((a) => a.name.toLowerCase().includes(q) || shown(a).toLowerCase().includes(q)) : all;
  if (!rows.length) return `<p class="sub">No automation has that name.</p>`;
  const groups = new Map<string, { who: Keeper | undefined; name: string; rows: Auto[] }>();
  for (const a of rows) {
    const who = keeperFor(a, keepers);
    const name = who?.name ?? hidden(a, people);
    const key = who?.id ?? `${a.ownerId}:${a.keeper ?? ""}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { who, name, rows: [] }));
    g.rows.push(a);
  }
  /* what stopped is never behind "N more" */
  for (const g of groups.values()) g.rows.sort((x, y) => Number(wrong(y) !== "") - Number(wrong(x) !== ""));
  const order = [...groups.keys()].sort((x, y) => groups.get(x)!.name.localeCompare(groups.get(y)!.name));
  const section = (key: string): string => {
    const g = groups.get(key)!;
    const n = q || open.has(key) ? g.rows.length : Math.min(g.rows.length, FIRST);
    const kf = g.who
      ? `<button class="kf" data-a="agent" data-id="${esc(g.who.id)}">${face(g.who.face, 58)}<b>${esc(g.who.name)}</b></button>`
      : `<div class="kf"><span class="nof" aria-hidden="true">${esc(g.name.charAt(0).toUpperCase())}</span><b>${esc(g.name)}</b></div>`;
    const more = g.rows.length > n ? `<button class="mr" data-a="more" data-k="${esc(key)}">${g.rows.length - n} more</button>` : "";
    return `<section class="kr" data-k="${esc(key)}">${kf}<div class="rows">${g.rows.slice(0, n).map((a) => row(a, now, menu)).join("")}${more}</div></section>`;
  };
  return order.map(section).join("");
}

/** The one thing worth offering, above the list: the question in bold, what else it means after it, and two answers. */
export function suggestionHtml(s: Suggestion | null, seed: string | undefined): string {
  if (!s) return "";
  const cut = s.text.indexOf("?") + 1 || s.text.length;
  const rest = s.text.slice(cut).trim();
  return `<section class="sg" aria-label="Suggestion">${seed ? face(seed, 40) : ""}<div><p><b>${esc(s.text.slice(0, cut))}</b>${rest ? ` <span>${esc(rest)}</span>` : ""}</p><div class="two"><button class="go" data-a="sg-yes">Set it up</button><button class="no" data-a="sg-no">No</button></div></div></section>`;
}

export function listHtml(rows: readonly Auto[], keepers: readonly Keeper[], people: ReadonlyMap<string, string>, open: ReadonlySet<string>, total: number, now: number, find = "", menu: Shown["menu"] = () => "", offer = ""): string {
  const how: Shown = { keepers, people, open, now, find, menu };
  const h = headline(rows);
  const cut = total > rows.length ? `<p class="note">The first ${rows.length} of ${total} are shown.</p>` : "";
  /* a short list is read, not searched */
  const box = rows.length > FIND_FROM || how.find ? `<input class="find" type="search" data-a="find" aria-label="Find an automation" placeholder="Find an automation" value="${esc(how.find)}">` : "";
  return `<h1>${esc(h.say)}${h.sub ? ` <span class="soft">${esc(h.sub)}</span>` : ""}</h1>${offer}${box}<div class="found">${foundHtml(rows, how)}</div>${cut}`;
}
