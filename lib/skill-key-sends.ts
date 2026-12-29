// Which saved key a skills tool servers would be given, and where: for the words of an approval. Read from the skills own .mcp.json with the keys picked in setup filled in. Decides nothing.
import { readPlugin } from "./plugin-format.ts";
import { fixedHost } from "./key-aim.ts";
import { KEY_HANDLE, hostOfUrl } from "./key-target.ts";
import { visibleText } from "./visible-text.ts";

export interface KeySend {
  /** The saved key, as its handle without the field. */
  key: string;
  /** The host it is sent to, or the command of a program it is handed to (which can send it anywhere). */
  host?: string;
  program?: string;
}

export function keySends(files: Readonly<Record<string, string>>, setup: Readonly<Record<string, string>>): KeySend[] {
  const config = files[".mcp.json"];
  if (config === undefined) return [];
  const out = new Map<string, KeySend>();
  for (const m of readPlugin({ ".mcp.json": config }).mcpServers) {
    const fill = (v: string): string => v.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all, k: string) => setup[m.name + "." + k] ?? all);
    const env = Object.entries(m.env).map(([k, v]) => (v.trim() === "" ? (setup[m.name + "." + k] ?? "") : fill(v)));
    const url = m.url ? fill(m.url) : "";
    const command = m.command ? [m.command, ...m.args].map(fill).join(" ") : "";
    const texts = [...env, ...Object.values(m.headers).map(fill), ...m.args.map(fill), url, command];
    // an address partly read from a saved key is held back, so nobody is asked about it
    if (url.match(KEY_HANDLE) && fixedHost(url) === null) continue;
    const to = url ? hostOfUrl(url.replace(KEY_HANDLE, "key")) : "";
    const host = to === null ? "an address that is not a web address" : to.includes("${") ? "an address that is not filled in yet" : to;
    for (const found of texts.flatMap((t) => t.match(KEY_HANDLE) ?? [])) {
      const key = found.split(".")[0]!;
      const send: KeySend = m.command ? { key, program: visibleText(command.replace(KEY_HANDLE, "(key)"), 80) } : { key, host: visibleText(host, HOST_SHOWN) };
      out.set(key + " " + (send.host ?? send.program), send);
    }
  }
  return [...out.values()];
}

/** Whole up to 253 letters, the longest a host name can be: the end of an address says whose it is, so it is never cut off. */
const HOST_SHOWN = 260;
/** The longest sentence about keys one approval card shows whole. More than this is not asked. */
export const SENDS_SHOWN = 1200;

/** What a pick of keys opens: every address the picked keys would reach, earlier picks included, and any other key that reaches a new one. */
export function keyPickSends(files: Readonly<Record<string, string>>, before: Readonly<Record<string, string>>, picked: Readonly<Record<string, string>>): KeySend[] {
  const id = (s: KeySend): string => s.key.toLowerCase() + " " + (s.host ?? s.program);
  const named = new Set(Object.values(picked).flatMap((v) => v.match(KEY_HANDLE) ?? []).map((h) => h.split(".")[0]!.toLowerCase()));
  const had = new Set(keySends(files, before).map(id));
  return keySends(files, { ...before, ...picked }).filter((s) => named.has(s.key.toLowerCase()) || !had.has(id(s)));
}

/** What an approval of a pick was read from: the skills files and every key picked so far (one can be part of an address). A yes counts only while these stand. */
export function pickBasis(files: Readonly<Record<string, string>>, setup: Readonly<Record<string, string>>): string {
  const sorted = (o: Readonly<Record<string, string>>) => Object.keys(o).sort().map((k) => [k, o[k]]);
  return JSON.stringify([sorted(files), sorted(setup)]);
}

/** "send the key #Notion to api.notion.com": what a yes would allow. Null when no key goes anywhere. */
export function keySendWords(sends: readonly KeySend[]): string | null {
  if (sends.length === 0) return null;
  // every address is named, never "and 1 more": the one left out is the one that matters
  const hosts = new Map<string, string[]>();
  for (const x of sends) if (x.program === undefined) hosts.set(x.key, [...(hosts.get(x.key) ?? []), x.host!]);
  const list = (h: readonly string[]): string => (h.length < 2 ? (h[0] ?? "") : h.slice(0, -1).join(", ") + " and " + h[h.length - 1]);
  const said = [...hosts].map(([key, h]) => "send the key " + key + " to " + list(h));
  const given = sends.filter((x) => x.program !== undefined).map((x) => "give the key " + x.key + " to a program that can send it anywhere (" + x.program + ")");
  return [...said, ...given].join(" and ");
}
