// Search over the loaded index: what a sentence means, which things match and why, the thing a sentence names, and the closest names. No state, no markup of its own except the one press line.
import { CastName } from '../cast.ts';
import { esc } from "../esc.ts";
import type { Item } from "./queries.ts";
import { AG, D, KINDS, type Kind } from "./bits.ts";

export const STOP = new Set("the a an of in on for to and or sent from with my our that this by it is are was were me show find get open please about".split(" "));
export const TIMEW: Array<[RegExp, string, number, number]> = [
  [/\blast week\b/, "last week", 5 * D, 12 * D],
  [/\bthis week\b/, "this week", 0, 5 * D],
  [/\byesterday\b/, "yesterday", D, 2 * D],
  [/\btoday\b/, "today", 0, D],
  [/\blast month\b/, "last month", 30 * D, 62 * D],
];
export const FIELDS = { name: "the name", from: "the sender", where: "the details", kw: "the text" };
export const KW_LABEL: Record<string, string> = { tables: "a row", files: "inside it", mail: "the message", calls: "the notes", loops: "what it does", apps: "what it does", learned: "what it does", skills: "what it does" };

export interface Parsed {
  all: string[];
  content: string[];
  time: [RegExp, string, number, number] | null;
}
export function parse(q: string): Parsed {
  let low = q.toLowerCase();
  let time: Parsed["time"] = null;
  for (const t of TIMEW)
    if (t[0].test(low)) {
      time = t;
      low = low.replace(t[0], " ");
      break;
    }
  const all = low
    .split(/[^a-z0-9.\-']+/)
    .filter(Boolean)
    .map((x) => x.replace(/^[.'-]+|[.'-]+$/g, ""))
    .filter(Boolean);
  const content = all.filter((x) => !STOP.has(x));
  return { all, content: content.length ? content : all, time };
}
export const has = (hay: string, t: string): boolean => hay.includes(t) || (t.length > 3 && t.endsWith("s") && hay.includes(t.slice(0, -1)));

export interface Hit {
  it: Item;
  inTime: boolean;
  why: string;
  outside: boolean;
  r: number;
}
export interface Group {
  g: Kind;
  hits: Hit[];
}

/** The base id of a thing a sentence names: a file loses its extension. */
export const baseId = (it: Item): string => (it.k === "file" ? it.name.replace(/\.[a-z0-9]+$/i, "") : it.id);

export function searchOver(itemsOf: (id: string) => Item[]): {
  find(q: string): Group[];
  named(q: string): Array<{ it: Item; len: number }>;
  thingLine(q: string, it: Item): string;
  closest(q: string): Item[];
} {
  function find(q: string): Group[] {
    const p = parse(q);
    if (!p.content.length) return [];
    const gs: Group[] = KINDS.map((g) => {
      let hits: Hit[] = [];
      itemsOf(g.id).forEach((it) => {
        const f = { name: it.name.toLowerCase(), from: (it.from ?? "").toLowerCase(), where: (it.where ?? "").toLowerCase(), kw: (it.kw ?? "").toLowerCase() };
        const why: string[] = [];
        let ok = true;
        let outside = false;
        for (const t of p.content) {
          const fld = has(f.name, t) ? "name" : has(f.from, t) ? "from" : has(f.kw, t) ? "kw" : has(f.where, t) ? "where" : null;
          if (!fld) {
            ok = false;
            break;
          }
          if (fld !== "name") outside = true;
          why.push(`${t} in ${fld === "kw" ? (KW_LABEL[g.id] ?? FIELDS.kw) : FIELDS[fld]}`);
        }
        if (!ok) return;
        const inTime = !p.time || (it.m >= p.time[2] && it.m < p.time[3]);
        hits.push({
          it,
          inTime,
          why: why.join(", ") + (p.time && inTime ? ", " + p.time[1] : ""),
          outside,
          r: p.content.every((x) => f.name.startsWith(x)) ? 0 : p.content.every((x) => has(f.name, x)) ? 1 : 2,
        });
      });
      if (p.time && hits.some((h) => h.inTime)) hits = hits.filter((h) => h.inTime);
      hits.sort((a, b) => a.r - b.r || a.it.m - b.it.m);
      return { g, hits };
    }).filter((x) => x.hits.length);
    gs.sort((a, b) => (a.hits[0]?.r ?? 0) - (b.hits[0]?.r ?? 0));
    return gs;
  }
  /** A sentence that names a thing is about that thing. */
  function named(q: string): Array<{ it: Item; len: number }> {
    const low = " " + q.toLowerCase().replace(/[^a-z0-9.\-' ]+/g, " ") + " ";
    const out: Array<{ it: Item; len: number }> = [];
    KINDS.forEach((g) =>
      itemsOf(g.id).forEach((it) => {
        const n = it.name.toLowerCase();
        if (n.length < 4) return;
        if (low.indexOf(" " + n + " ") >= 0) out.push({ it, len: n.length });
      }),
    );
    out.sort((a, b) => b.len - a.len);
    return out;
  }
  function thingLine(q: string, it: Item): string {
    const n = it.name;
    const rest = q
      .replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), " ")
      .replace(/\s+/g, " ")
      .trim()
      .replace(/^(please|and|then|to|can you|could you)\s+/i, "")
      .trim();
    const ag = it.who && AG[it.who] ? it.who : "mira";
    const A = AG[ag] ?? `${CastName("mira")}`;
    const wh = /^(what|why|how|when|who|where|is|are|does|did|can|do|will)\b/i.test(rest) || /\?$/.test(rest);
    const text = !rest ? `Open ${n}` : wh ? `Open ${n} and ask ${A}: ${rest}` : `Open ${n} and ask ${A} to ${rest}`;
    return `<button class="lb-thing" data-a="thing" data-id="${esc(baseId(it))}"><span>${esc(text)}</span></button>`;
  }
  function closest(q: string): Item[] {
    const t = q.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (t.length < 2) return [];
    const tri = (s0: string): Set<string> => {
      const a = new Set<string>();
      const s = "  " + s0 + " ";
      for (let i = 0; i < s.length - 2; i++) a.add(s.slice(i, i + 3));
      return a;
    };
    const tq = tri(t);
    const sc: Array<{ it: Item; s: number }> = [];
    KINDS.forEach((g) =>
      itemsOf(g.id).forEach((it) => {
        const tn = tri(it.name.toLowerCase().replace(/[^a-z0-9]/g, ""));
        let c = 0;
        tq.forEach((x) => {
          if (tn.has(x)) c++;
        });
        const s = c / Math.max(tq.size, 1);
        if (s >= 0.34) sc.push({ it, s });
      }),
    );
    return sc.sort((a, b) => b.s - a.s).slice(0, 3).map((x) => x.it);
  }
  return { find, named, thingLine, closest };
}
