// What is about to be added, however it was found: the catalog, a pasted line or an imported file. Pure.
import { looksSecret, type ConnectionDraft } from "../../../../lib/mcp-import.ts";
import { connectionName, headerValue, planEntry, type CatalogEntry } from "../../../../lib/mcp-registry.ts";

export interface Ask { key: string; label?: string; into: "env" | "header"; secret: boolean; required: boolean; description?: string; template?: string; prefix?: string; found?: string }
export interface Plan {
  name: string;
  title: string;
  url?: string;
  command?: string;
  args: string[];
  env: Record<string, string>;
  headers: Record<string, string>;
  asks: Ask[];
  oauth: boolean;
  source: "registry" | "paste" | "import";
  sourceRef?: string;
}

export function fromEntry(entry: CatalogEntry): Plan {
  const p = planEntry(entry);
  return {
    name: p.name, title: p.title || p.name, ...(p.url ? { url: p.url } : {}), ...(p.command ? { command: p.command } : {}), args: p.args, env: {}, headers: {},
    asks: p.asks.map((a) => ({ key: a.name, into: a.into, secret: a.secret, required: a.required, ...(a.description ? { description: a.description } : {}), ...(a.value ? { template: a.value } : {}) })),
    oauth: p.oauth, source: "registry", sourceRef: entry.id,
  };
}

/** A key written into an address would be kept and shown with it, so such an address is refused. */
function keyInAddress(url: string): boolean {
  try {
    const u = new URL(url);
    return !!u.username || !!u.password || [...u.searchParams].some(([k, v]) => looksSecret(k, v));
  } catch {
    return true;
  }
}
export function problemOf(d: ConnectionDraft): string {
  if (d.problem) return d.problem;
  return d.url && keyInAddress(d.url) ? "That address has a key in it. Take the key out and enter it as a key." : "";
}
/** A server known only by a number or by "localhost" is called by its whole address: the first part alone ("127") names nothing. */
function plainTitle(d: ConnectionDraft): string {
  if (!d.url) return d.name;
  try {
    const u = new URL(d.url);
    return /^(localhost|\d+(\.\d+){3}|\[.*\])$/.test(u.hostname) ? u.host : d.name;
  } catch {
    return d.name;
  }
}
export function fromDraft(d: ConnectionDraft, source: "paste" | "import"): Plan {
  return {
    name: connectionName(d.name), title: plainTitle(d), ...(d.url ? { url: d.url } : {}), ...(d.command ? { command: d.command } : {}), args: d.args, env: d.env, headers: d.headers,
    asks: [
      ...d.secrets.map((s): Ask => ({ key: s.key, into: s.into, secret: true, required: true, ...(s.prefix ? { prefix: s.prefix } : {}), found: s.value })),
      ...d.needs.map((n): Ask => ({ key: n.key, into: n.into, secret: n.secret, required: true, ...(n.prefix ? { prefix: n.prefix } : {}) })),
    ],
    // an address alone says nothing about signing in: it is added as it is, and becomes a sign-in only if the server refuses it
    oauth: false, source,
  };
}

/** The address without its query, for words that other people read */
export const shortAddress = (p: Plan): string => (p.url ? p.url.replace(/[?#].*$/, "") : [p.command, ...p.args].join(" "));

/** The env and headers to send: handles for keys, the typed words for the rest. */
export function filled(p: Plan, typed: (i: number) => string, handles: Record<string, string>): { env: Record<string, string>; headers: Record<string, string> } {
  const env = { ...p.env }, headers = { ...p.headers };
  p.asks.forEach((a, i) => {
    const value = a.secret ? handles[a.key] : typed(i);
    if (!value) return;
    (a.into === "env" ? env : headers)[a.key] = a.template ? headerValue(a.template, value) : (a.prefix ?? "") + value;
  });
  return { env, headers };
}
