// What a grant is about, in one spelling (chat design, holes 1 and 3). A grant names an act and a target: this file reads the target out of a capability's or a step's input, and hashes a definition, so
// the module that writes a grant and the Gate that matches one read the same words. Nothing here decides: the Gate does (modules/gate/handlers/grants.ts).
import { canonical } from "./canonical.ts";

/** Another person or the public sees it. Everything else an agent does stays inside Vyre, your computer or its computer. */
export const OUTWARD_ACTS: ReadonlySet<string> = new Set([
  "send",
  "post",
  "pay",
  "push_protected",
  "site_promote",
  "signature_send",
]);

/** Acts that send nothing out, cost nothing and open nothing to anyone: they stay free of the rule of two (kernel law 6). Every other act, a new one too, is held after outside words. */
const FREE_AFTER_OUTSIDE: ReadonlySet<string> = new Set(["approve", "delete", "deploy", "agent_erase"]);
export const heldAfterOutside = (act: string): boolean => !FREE_AFTER_OUTSIDE.has(act);

/** The target of a row that covers whatever its step reaches: a person wrote that step, so what it computes is theirs. Also the row of a step that has no target to name. */
export const ANY_TARGET = "*";

export const LIST_KEYS = ["to", "cc", "bcc", "recipients", "emails", "attendees", "reviewers", "hosts", "signers"] as const;
export const ONE_KEYS = [
  "url",
  "repo",
  "channel",
  "channelId",
  "conversationId",
  "documentId",
  "spreadsheetId",
  "fileId",
  "itemId",
  "eventId",
  "invoiceId",
  "server",
] as const;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const hasTemplate = (v: unknown): boolean =>
  typeof v === "string"
    ? v.includes("{{")
    : Array.isArray(v)
      ? v.some(hasTemplate)
      : isObj(v)
        ? Object.values(v).some(hasTemplate)
        : false;

function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}
/** Every address in a piece of text, also one in a display name: which of two a mail service uses is not ours to guess. */
const ADDRESS = /[^\s<>"'(),;]*@[^\s<>"'(),;]*/g;
/** "Lee Park <lee@acme.com>, sam@acme.com" and { email } rows, as plain lower-case addresses. A row we cannot read is kept as it is: a target nobody named, never no target. */
function people(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(people);
  if (isObj(v)) {
    // every one of them: the door lets unknown fields in, so a row may name one person and send to another
    const named = [v["email"], v["address"], v["id"], v["login"]].filter((x) => x !== undefined && x !== null && x !== "");
    return named.length > 0 ? named.flatMap(people) : [JSON.stringify(v).toLowerCase()];
  }
  if (typeof v !== "string") return [];
  return v
    .split(/[,;]/)
    .flatMap((s) => s.match(ADDRESS) ?? [/<([^>]+)>/.exec(s)?.[1] ?? s])
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s !== "");
}
function one(key: string, v: unknown): string[] {
  if (typeof v !== "string" || v === "") return [];
  return [key === "url" ? hostOf(v) : v.toLowerCase()];
}

/** Everything this call reaches, in one spelling, one level into a nested `input` (a connector or an outside tool call). Empty when the input names nothing. A value with {{ }} in it is a target too: in a call nothing fills it in any more, so it is an address like any other. */
export function targetsOf(input: unknown): string[] {
  if (!isObj(input)) return [];
  const out = new Set<string>();
  for (const k of LIST_KEYS) for (const t of people(input[k])) out.add(t);
  for (const k of ONE_KEYS) for (const t of one(k, input[k])) out.add(t);
  if (isObj(input["input"])) for (const t of targetsOf(input["input"])) out.add(t);
  return [...out];
}

/** The targets a step's definition names. A value a template fills is not a target yet (targetIsComputed). */
export function namedTargetsOf(input: unknown): string[] {
  if (!isObj(input)) return [];
  const plain = (v: unknown): unknown => (Array.isArray(v) ? v.filter((x) => !hasTemplate(x)) : hasTemplate(v) ? undefined : v);
  const at = (o: Record<string, unknown>): Record<string, unknown> =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "input" && isObj(v) ? at(v) : plain(v)]));
  return targetsOf(at(input));
}

/** A value where a target goes is a template: what it reaches is known only when a Run renders it. */
export function targetIsComputed(input: unknown): boolean {
  if (!isObj(input)) return false;
  if ([...LIST_KEYS, ...ONE_KEYS].some((k) => hasTemplate(input[k]))) return true;
  return isObj(input["input"]) && targetIsComputed(input["input"]);
}

/** One spelling of a link: no fragment, trailing punctuation gone. A bare "example.test/a" is https. Null when it is not a web address. */
export function normalLink(raw: string): string | null {
  const s = raw.trim().replace(/[)\]>.,;:!?'"]+$/, "");
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^https?:\/\//i.test(s)) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.hash = "";
    return u.href;
  } catch {
    return null;
  }
}
const LINK = /https?:\/\/[^\s<>"'`)\]]+|(?<![\w@.-])(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>"'`)\]]*/gi;
/** The web addresses in a piece of text, at most `max`. */
export function linksIn(text: string, max = 200): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(LINK)) {
    const l = normalLink(m[0]);
    if (l !== null) out.add(l);
    if (out.size >= max) break;
  }
  return [...out];
}

/** A link for a log line: never its query string, which is where a request carries data. */
export function logLink(raw: string): string {
  try {
    const u = new URL(raw);
    return `${u.origin}${u.pathname}`;
  } catch {
    return "";
  }
}

/** The hash a grant is bound to: any edit of the definition, however small, changes it. Web Crypto, so a module can use it (the crypto imports stay in the kernel, boundary B3). */
export async function definitionHash(definition: unknown): Promise<string> {
  const plain = JSON.parse(JSON.stringify(definition ?? null)) as unknown;
  const d = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(plain)));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Does what the person named cover what the call reaches? The same value, a name found in an address ("sarah" in sarah.jones@acme.com), a host or a repo's last part. */
export function namedCovers(named: string, target: string): boolean {
  if (named === target) return true;
  const n = named.toLowerCase(),
    t = target.toLowerCase();
  if (t.endsWith(`/${n}`) || t.startsWith(`${n}/`) || t.endsWith(`.${n}`)) return true;
  const [local, domain] = t.split("@");
  if (domain === undefined) return false;
  return (local ?? "").split(/[._+-]/).includes(n) || domain.split(".").includes(n);
}
