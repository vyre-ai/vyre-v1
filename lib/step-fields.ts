// May a lasting yes be kept for this call? Only when Vyre reads every field of it: each one either says where it goes and is read in full, or is known to say something else. No list of suspicious names:
// whatever is not known here counts for that one message only, and the card names it.
import { LIST_KEYS, ONE_KEYS } from "./grants.ts";

const words = (s: string): ReadonlySet<string> => new Set(s.split(" "));
/** What a message says. In a connected app, in a web step's data and in a step Vyre does not know these are all that passes, and only as plain text. */
const SAID = words("text body subject title description");
const ENVELOPE = words("connectionId idempotencyKey");

/** The other harmless fields of one kind of step Vyre knows. A name that is harmless for one kind says nothing about another. */
interface Kind {
  says: ReadonlySet<string>;
  /** content whatever its shape: files, where to sign, the cells of a sheet */
  whole?: ReadonlySet<string>;
  /** objects read field by field, with the fields that pass inside each */
  parts?: ReadonlyMap<string, ReadonlySet<string>>;
  /** what `input` holds here is another program's: read as data, receivers and words only */
  app?: true;
}
const WHEN = words("date dateTime timeZone");
const OTHER: Kind = { says: words("") };
const WEB: Kind = {
  says: words("method timeoutMs contentType"),
  parts: new Map([["auth", words("kind handle header username")], ["headers", words("content-type contentType Content-Type accept Accept")]]),
};
const KINDS: readonly (readonly [RegExp, Kind])[] = [
  [
    /^(mail\.send(_as)?|(google|ms)\.(gmail|mail|user)\.send_message|(resend|mailgun)\.send_email|email_builder\.send_test)$/,
    {
      says: words("as accountId mailboxId senderId html inReplyTo references replyToMessageId route holdFor sendAt sendAtOnce unsubscribe templateKey recordId fileIds draftOnly"),
      whole: words("attachments"),
    },
  ],
  [/^(telephony\.send_sms|twilio\.sms\.send|chat\.message_person)$/, { says: words("numberId senderId mediaFileIds sendAt sendAtOnce transactional recordId") }],
  [
    /^((google|ms)\.calendar\.|calendar\.|meetings\.)/,
    {
      says: words("as summary location startsAt endsAt allDay agenda conference teamsMeeting sendUpdates joinProvider"),
      parts: new Map([["start", WHEN], ["end", WHEN]]),
    },
  ],
  [/^(esign|documenso|docusign|dropbox_sign)\./, { says: words("message expiresInDays provider plainOk recordId"), whole: words("places") }],
  [/^(google\.(sheets|docs|drive)|ms\.(workbook|drive)|dropbox\.files|mounts)\./, { says: words("as name range sheet valueInputOption"), whole: words("values") }],
  [/^github\./, { says: words("labels number") }],
  [/^automations\.http_(read|send)$/, WEB],
  [/^automations\.code_reach$/, { says: words("code language timeoutMs"), whole: words("handed") }],
  [/^(connectors\.run|engine\.mcp\.call)$/, { says: words("key action dryRun connector tool agentId"), app: true }],
];
const ROW_ID = ["email", "address", "id", "login"] as const;
const ROW_MORE: ReadonlySet<string> = new Set(["name", "displayName", "order", "optional", "role", "type"]);

const EMAIL = String.raw`[^\s<>@,;:"()]+@[^\s<>@,;:"()]+`;
const ONE_ADDRESS = new RegExp(`^(?:${EMAIL}|[^<>@]*<\\s*${EMAIL}\\s*>)$`);
const PHONE = /^\+?[\d ().\/-]+$/;
const TOKEN = /^[^\s<>@,;"()]*@?[^\s<>@,;"()]+$/;

export interface UnknownField {
  path: string;
  value: string;
  /** a field Vyre reads, holding something it cannot read in full */
  unread: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const empty = (v: unknown): boolean => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
const template = (v: unknown): boolean => typeof v === "string" && v.includes("{{");
const flat = (v: unknown): boolean => (Array.isArray(v) ? v.every(flat) : !isObj(v));

function address(s: string): boolean {
  if (ONE_ADDRESS.test(s) || TOKEN.test(s)) return true;
  const digits = s.replace(/\D/g, "").length;
  return PHONE.test(s) && digits >= 5 && digits <= 15;
}

/** Is every receiver in this value one that targetsOf reads? A template counts in a saved step only: what it becomes is checked while it runs. */
function readable(v: unknown, draft: boolean): boolean {
  if (empty(v)) return true;
  if (Array.isArray(v)) return v.every((x) => readable(x, draft));
  if (isObj(v)) {
    const ids = ROW_ID.filter((k) => v[k] !== undefined);
    const plain = (x: unknown): boolean => typeof x === "number" || typeof x === "boolean" || x === null || (typeof x === "string" && !/[<>@\r\n]/.test(x));
    return ids.length === 1 && Object.entries(v).every(([k, x]) => k === ids[0] || (ROW_MORE.has(k) && plain(x))) && readable(v[ids[0]!], draft);
  }
  if (typeof v !== "string") return false;
  if (template(v)) return draft;
  return v.split(/[,;]/).map((s) => s.trim()).every((s) => s === "" || (!/[\r\n\t]/.test(s) && address(s)));
}

function single(key: string, v: unknown, draft: boolean): boolean {
  if (empty(v)) return true;
  if (typeof v !== "string") return false;
  if (template(v)) return draft;
  if (/[\s,;<>]/.test(v)) return false;
  if (key !== "url") return true;
  try {
    const u = new URL(v);
    return /^https?:$/.test(u.protocol) && u.username === "" && u.password === "";
  } catch {
    return false;
  }
}

const shown = (v: unknown): string => (typeof v === "string" ? v : (JSON.stringify(v) ?? ""));

interface Read {
  kind: Kind;
  draft: boolean;
  out: UnknownField[];
}
/** Where a value sits. `receivers`: targetsOf reads receivers here. `says`: what else passes besides what the message says. `written`: parsed out of text, so an empty value still counts (a second copy of a name can hide the first). */
interface Spot {
  at: string;
  receivers: boolean;
  says: ReadonlySet<string> | null;
  written?: true;
}

const add = (r: Read, path: string, v: unknown, unread: boolean): void => void r.out.push({ path, value: shown(v), unread });
const oneLine = (k: string, v: string): boolean => (k !== "subject" && k !== "title") || !/[\r\n]/.test(v);

/** The text of a web step when it may be data with fields: JSON or a form, read as data. Data Vyre can not read counts for this one message. */
function sent(text: string, type: string, r: Read, path: string): void {
  if (r.draft && template(text)) return;
  const t = text.trim();
  // a form may start with "&", or with anything at all: one "&name=" after the start is enough for the other end to read a field there
  const form = /x-www-form-urlencoded/i.test(type) || /^[\w.\[\]%+-]{1,60}=|&\s*[\w.\[\]%+-]{1,60}\s*=/.test(t);
  const data = /^[{[<]/.test(t) || (type !== "" && !/^\s*text\/plain\b/i.test(type));
  if (!form && !data) return;
  const spot: Spot = { at: `${path}.`, receivers: false, says: null, written: true };
  let parsed: unknown;
  try {
    parsed = JSON.parse(t);
  } catch {
    if (form && !/^[{[<]/.test(t)) walk(Object.fromEntries(new URLSearchParams(t)), spot, r);
    else add(r, path, text, true);
    return;
  }
  if (!isObj(parsed)) return add(r, path, text, true);
  walk(parsed, spot, r);
  // a name written twice: the last one is read here, and the other end may take the first
  if ((t.match(/"(?:[^"\\]|\\.)*"\s*:/g)?.length ?? 0) > members(parsed)) add(r, path, text, true);
}
const members = (v: unknown): number =>
  Array.isArray(v) ? v.reduce<number>((n, x) => n + members(x), 0) : isObj(v) ? Object.values(v).reduce<number>((n, x) => n + 1 + members(x), 0) : 0;

/** The part of a link after "?": it is data like any other. The host is what a yes is kept for. */
function queryOf(url: string, r: Read): void {
  if (!URL.canParse(url)) return;
  walk(Object.fromEntries(new URL(url).searchParams), { at: "url?", receivers: false, says: null, written: true }, r);
}

function walk(input: Record<string, unknown>, spot: Spot, r: Read): void {
  const { at, receivers, says } = spot;
  const web = receivers && r.kind === WEB;
  const type = isObj(input["headers"]) ? String(Object.entries(input["headers"]).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "") : "";
  for (const [k, v] of Object.entries(input)) {
    const path = `${at}${k}`;
    if (receivers && (LIST_KEYS as readonly string[]).includes(k)) {
      if (!readable(v, r.draft)) add(r, path, v, true);
    } else if (receivers && (ONE_KEYS as readonly string[]).includes(k)) {
      if (!single(k, v, r.draft)) add(r, path, v, true);
      else if (web && k === "url" && typeof v === "string") queryOf(v, r);
    } else if (receivers && k === "input") {
      // receivers are read at the top and in a nested `input` only (targetsOf), so anywhere else they are not known
      if (isObj(v)) walk(v, { at: `${path}.`, receivers: true, says: r.kind.app ? null : says }, r);
      else if (!(empty(v) || (r.draft && template(v)))) add(r, path, v, true);
    } else if (empty(v) && !spot.written) {
      continue;
    } else if (SAID.has(k)) {
      if (typeof v !== "string" || !oneLine(k, v)) add(r, path, v, false);
      else if (web && k === "text") sent(v, type, r, path);
    } else if (receivers && ((k === "calendarId" && v === "primary") || (k === "contactId" && !empty(input["to"])))) {
      continue;
    } else if (says === null) {
      // an object Vyre does not know is named by what is in it, and by itself when nothing in it stands out
      const before = r.out.length;
      if (isObj(v)) walk(v, { at: `${path}.`, receivers: false, says: null }, r);
      if (r.out.length === before) add(r, path, v, false);
    } else if (web && (k === "json" || k === "query") && isObj(v)) {
      walk(v, { at: `${path}.`, receivers: false, says: null }, r);
    } else if (r.kind.parts?.has(k) && isObj(v)) {
      walk(v, { at: `${path}.`, receivers: false, says: r.kind.parts.get(k)! }, r);
    } else if (!r.kind.whole?.has(k) && !((says.has(k) || ENVELOPE.has(k)) && flat(v))) {
      add(r, path, v, false);
    }
  }
}

const filled = (v: unknown): boolean => (Array.isArray(v) ? v.some(filled) : isObj(v) ? Object.entries(v).some(([k, x]) => k.includes("{{") || filled(x)) : template(v));
const filledLink = (input: unknown): boolean => isObj(input) && (template(input["url"]) || filledLink(input["input"]));

/**
 * Does the Run put something of its own where Vyre can not check it while the step runs: any part of a link, or a value handed to code? Read from the saved step, because what a Run sends no longer shows
 * which part it filled in. A yes to such a call is for that one message.
 */
export function filledByRun(stepKey: string, input: unknown): boolean {
  if (stepKey === "code") return isObj(input) && (filled(input["source"]) || filled(input["input"]));
  return filledLink(input);
}

/** The fields of a call Vyre does not know or cannot read in full. `cap` is what the step calls; `draft`: a saved step, where a template stands for what a run fills in. */
export function unknownFields(input: unknown, cap: string | undefined, draft = false): UnknownField[] {
  const out: UnknownField[] = [];
  const kind = (cap === undefined ? undefined : KINDS.find(([name]) => name.test(cap))?.[1]) ?? OTHER;
  if (isObj(input)) walk(input, { at: "", receivers: true, says: kind.says }, { kind, draft, out });
  return out;
}
