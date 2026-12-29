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

// What may go by itself under a lasting yes (TRUST-2.0 "Sending by itself"): plain words, and nothing else. Every way of hiding something in a send is not chased: a call that is not on this
// list, a field that is not named for it, any formatting and anything that looks like an address asks. A yes given on a mail card never lets a call or a calendar invite go.
const MAIL = ["mailboxId", "senderId", "to", "cc", "bcc", "subject", "text", "contactId", "idempotencyKey"];
const PLAIN_FIELDS: Readonly<Record<string, readonly string[]>> = {
  "mail.send": [...MAIL, "route", "sendAt", "holdFor", "unsubscribe"],
  "mail.send_as": MAIL,
  "chat.message_person": ["to", "body", "timing", "at", "urgent", "idempotencyKey"],
  "chat.post": ["threadId", "body", "clientId", "idempotencyKey"],
  "telephony.send_sms": ["numberId", "senderId", "to", "body", "contactId", "sendAt", "transactional", "idempotencyKey"],
  "twilio.sms.send": ["numberId", "from", "to", "body", "idempotencyKey"],
};
/** The fields a person reads as words. Every other listed field is an id, a time or a switch. */
const WORDS = new Set(["subject", "text", "body"]);
const RECIPIENT_KEYS = new Set(["address", "name", "contactId"]);
/** Letters that are not seen (also variation selectors, fillers, private and unassigned ones): a send that carries one asks. */
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Co}\p{Cn}\u0000-\u0008\u000B\u000C\u000E-\u001F\u2800]/u;
/** The one unseen sign ordinary words carry: the single "show as a picture" mark after an emoji or a keycap. */
const EMOJI_MARK = /(?<=\p{Extended_Pictographic})\uFE0F|(?<=[0-9#*])\uFE0F(?=\u20E3)/gu;
/** Formatting that can say one thing and open another: a tag, a Markdown link or picture, an HTML entity, a backslash escape. */
const FORMATTING = /<[a-z!\/?]|\]\s*[(\[:]|&#?[a-z0-9]+;|\\[!-\/:-@]/i;
/** Anything a reader of the message might open: a scheme, "//host", a name with a dot ending (a mail address too), four numbers. */
const OPENS = /[a-z][a-z0-9+.-]*:\/\/|\b(?:https?|mailto|tel|sms|data|ftp|file|javascript|geo|magnet|facetime|skype|zoommtg|msteams|slack|whatsapp|tg):\S|\/\/[\p{L}\p{M}\p{N}\p{S}]|[\p{L}\p{M}\p{N}\p{S}_-]\.(?:\p{L}[\p{L}\p{M}]|xn--)|\[[0-9a-f]{0,4}(?::[0-9a-f.]{0,15}){2,}[\]%]|\b\d{1,3}(?:\.\d{1,3}){3}\b/iu;

function plainWords(v: unknown): boolean {
  if (typeof v !== "string") return false;
  // wide letters and the other full stops read as the plain ones
  const s = v.normalize("NFKC").replaceAll("\u3002", ".");
  return !UNSEEN.test(v.replace(EMOJI_MARK, "")) && !FORMATTING.test(s) && !OPENS.test(s);
}

/** The fields that say which address, number or way a send leaves from. */
const SENDER_KEYS = ["mailboxId", "senderId", "numberId", "from", "route"] as const;
/** What this call is sent as, in one spelling; "" when the input names none (a chat message goes as the agent). A lasting yes holds for the sender it was given for. */
export function senderOf(input: unknown): string {
  if (!isObj(input)) return "";
  return [...new Set(SENDER_KEYS.map((k) => input[k]).filter((v) => typeof v === "string" && v !== ""))].sort().join("|");
}

/** Is this call only words a person reads, in fields we know? What cannot be told counts as no. */
export function plainOnly(cap: string, input: unknown): boolean {
  const fields = PLAIN_FIELDS[cap];
  if (!fields || !isObj(input)) return false;
  return Object.entries(input).every(([key, value]) => {
    // an empty field carries nothing
    if (value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0)) return true;
    if (!fields.includes(key)) return false;
    if (WORDS.has(key)) return plainWords(value);
    // who it goes to is matched against the rule by itself; a name beside an address is shown to the reader, so it is words
    if (Array.isArray(value)) return value.every((r) => isObj(r) && Object.keys(r).every((k) => RECIPIENT_KEYS.has(k)) && (r["name"] === undefined || plainWords(r["name"])));
    return typeof value !== "object";
  });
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
