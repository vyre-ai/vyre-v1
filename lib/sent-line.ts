// What a yes under "I did not go ahead with this" would send, all of it, for the line a person reads before typing it (host/src/daemon/check-hook.ts).
import { redact } from "./secret-scrub.ts";
import { visibleText } from "./visible-text.ts";

const STR = (v: unknown): string => (typeof v === "string" ? v : "");
/** Fields that choose how it goes, not what or to whom. Anything else with a value is not said by the line, so there is no line. */
const QUIET = ["idempotencyKey", "connectionId", "mailboxId", "senderId", "route", "stamp", "holdFor", "contactId", "draftId", "replyToMessageId", "inReplyTo"];
// A message to a teammate and a post in a chat are left out on purpose: the call holds ids, so a line could not say who or where.
const SAID: Readonly<Record<string, readonly string[]>> = {
  "mail.send": ["to", "cc", "bcc", "subject", "text"],
  "mail.send_as": ["to", "cc", "bcc", "subject", "text"],
  "telephony.send_sms": ["to", "body"],
  "twilio.sms.send": ["to", "body"],
};

/** The addresses themselves, never the names beside them: a name is whatever the agent wrote. Null when one has none. */
function addresses(v: unknown): string[] | null {
  const list = v === undefined ? [] : Array.isArray(v) ? v : [v];
  const out = list.map((r) => (typeof r === "string" ? r : STR((r as { address?: unknown } | null)?.address)));
  return out.every(Boolean) ? out : null;
}

const quoted = (v: string): string => `“${v.replace(/\s+/g, " ").trim()}”`;

/** Null: this can not all be said in a line, so the person reads it on a card. */
export function sentLine(cap: string, input: unknown): string | null {
  const i = (input ?? {}) as Record<string, unknown>;
  const said = SAID[cap];
  if (!said) return null;
  const empty = (v: unknown): boolean => v === undefined || v === null || v === false || v === "" || (Array.isArray(v) && v.length === 0);
  if (Object.entries(i).some(([k, v]) => !empty(v) && !said.includes(k) && !QUIET.includes(k))) return null;
  const words = STR(i["text"]) || STR(i["body"]);
  if (!words) return null;
  const [to, cc, bcc] = [addresses(i["to"]), addresses(i["cc"]), addresses(i["bcc"])];
  if (!to?.length || !cc || !bcc) return null;
  const head = `${cap.startsWith("mail.") ? "email" : "text"} ${to.join(", ")}${cc.length ? `, copy to ${cc.join(", ")}` : ""}${bcc.length ? `, hidden copy to ${bcc.join(", ")}` : ""}`;
  const subject = STR(i["subject"]);
  const line = `${head}${subject ? `, subject ${quoted(subject)}` : ""}, saying ${quoted(words)}`;
  // something in it is hidden from the reader, or does not show as written: the line would not be the whole of it
  const hidden = redact(line).text !== line || visibleText(line, line.length) !== line;
  return hidden ? null : line;
}

/** What a command line says about a command: the fields that choose where and how long, beside the command itself. */
const COMMAND_SAID: Readonly<Record<string, string>> = { "terminal.run": "run", "terminal.job.start": "keep running", "terminal.open": "run" };
const COMMAND_QUIET = ["idempotencyKey", "terminalId", "session", "agentId", "name", "timeoutSec", "background", "untilLine", "restart", "host", "computer", "cwd", "folder", "command"];

/** The command whole, as written, and the computer it runs on. Null: it can not be shown so, and no "yes" under a line may run it. `ran`: the computer it really goes to, which the input alone may not say or may say wrongly. */
export function commandLine(cap: string, input: unknown, ran: string | undefined): string | null {
  const i = (input ?? {}) as Record<string, unknown>;
  const verb = COMMAND_SAID[cap];
  const command = STR(i["command"]);
  if (!verb || !command) return null;
  if (Object.entries(i).some(([k, v]) => v !== undefined && v !== null && !COMMAND_QUIET.includes(k) && !(typeof v === "object" && Object.keys(v as object).length === 0))) return null;
  const computer = STR(i["computer"]);
  // a name goes with it only where it chose the computer: a named terminal decides that itself
  const on = ran === "agent_computer" ? "on the agent's computer" : ran !== "device" ? "" : computer && !STR(i["terminalId"]) ? `on your computer \u201C${computer}\u201D` : "on your computer";
  if (!on) return null;
  const dir = STR(i["cwd"]) || STR(i["folder"]);
  const line = `${verb} the command \u201C${command}\u201D${dir ? ` in \u201C${dir}\u201D` : ""} (${on})`;
  const hidden = redact(line).text !== line || visibleText(line, line.length) !== line || /[\n\r\t]/.test(line);
  return hidden ? null : line;
}
