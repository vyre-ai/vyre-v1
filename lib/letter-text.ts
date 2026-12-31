// What stands in a letter an agent read, whichever way it was read: Vyre own mail, or a connected Google or Microsoft account. Used to hand over the saving tool, and to read the letter again when its login is saved.
import { HIDDEN, passwordsIn } from "./letter-logins.ts";
import { charsetOf, decodePart, htmlToText } from "./mail-parse.ts";

type Row = Record<string, unknown>;
const row = (v: unknown): Row => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.map(row) : []);
const shown = (text: string, html: string): string => (text.trim() !== "" ? text : html === "" ? "" : htmlToText(html));

export interface ReadLetter {
  id: string;
  text: string;
  subject: string;
  from: string;
}

const PARTS = 200;
const header = (part: Row, name: string): string => str(rows(part["headers"]).find((h) => str(h["name"]).toLowerCase() === name)?.["value"]);

/** The words of a Gmail message: its plain part, else its HTML one. An attached file is not the letter. */
function gmailText(payload: Row): string {
  const found = { plain: "", html: "" };
  const open = [payload];
  for (let n = 0; open.length > 0 && n < PARTS; n++) {
    const part = open.shift()!;
    open.unshift(...rows(part["parts"]));
    const kind = part["mimeType"] === "text/plain" ? "plain" : part["mimeType"] === "text/html" ? "html" : null;
    const data = str(row(part["body"])["data"]);
    if (kind && data !== "" && str(part["filename"]) === "" && found[kind] === "")
      found[kind] = decodePart(data, { base64url: true, charset: charsetOf(header(part, "content-type")) ?? null });
  }
  return shown(found.plain, found.html);
}

const gmail = (m: Row): ReadLetter => {
  const payload = row(m["payload"]);
  return { id: str(m["id"]), text: gmailText(payload), subject: header(payload, "subject"), from: header(payload, "from") };
};

const outlook = (o: Row): ReadLetter => {
  const m = row(o["message"]);
  const body = str(o["body"]);
  return {
    id: str(m["id"]),
    text: /<[a-z!/]/i.test(body) ? htmlToText(body) : body,
    subject: str(m["subject"]),
    from: str(row(row(m["from"])["emailAddress"])["address"]) || str(row(m["from"])["address"]),
  };
};

const READS: Readonly<Record<string, (o: Row) => ReadLetter[]>> = {
  "mail.message.get": (o) => {
    const m = row(o["message"]);
    return [{ id: str(m["id"]), text: shown(str(o["text"]), str(o["html"])), subject: str(m["subject"]), from: str(row(m["from"])["address"]) }];
  },
  "mail.thread.get": (o) => rows(o["messages"]).map((m) => ({ id: str(m["id"]), text: shown(str(m["body"]), str(m["html"])), subject: str(m["subject"]), from: str(row(m["from"])["address"]) })),
  "google.gmail.get_message": (o) => [gmail(row(o["message"]))],
  "google.gmail.get_thread": (o) => rows(o["messages"]).map(gmail),
  "ms.mail.get_message": (o) => [outlook(o)],
};

/** The letters in what a mail read gave back; none for any other call. */
export const lettersIn = (cap: string, output: unknown): ReadLetter[] => (Object.hasOwn(READS, cap) ? READS[cap]!(row(output)) : []);

/** Does a letter in this answer hold a password? The agent's own answer already has it hidden. */
export const hasLogin = (cap: string, output: unknown): boolean => lettersIn(cap, output).some((l) => l.text.includes(HIDDEN) || passwordsIn(l.text).length > 0);
