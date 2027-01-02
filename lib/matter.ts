// One matter, one agent (ticket 630). A matter is one person (by address or number, and by contact) and one subject. Before a message from an agent leaves, the agent takes it (modules/gate/handlers/matter.ts).
// Pure lists and words only. Every capability that sends a message is named here, as held or as not held with the reason; modules/gate/tests/matter.test.ts fails for one that is in neither.

/** Sends that take the matter wherever they are called from. */
export const HELD_SENDS: ReadonlySet<string> = new Set(["mail.send", "mail.send_as", "telephony.send_sms"]);
/** Sends straight to a provider. Taken at the top of a call only: inside mail.send they are the same message. */
export const PROVIDER_SENDS: ReadonlySet<string> = new Set([
  "google.gmail.send_message",
  "google.user.send_message",
  "ms.mail.send_message",
  "ms.user.send_message",
  "mailgun.send_email",
  "resend.send_email",
  "twilio.sms.send",
]);

/** Ways out that do not take a matter, each with why. */
export const NOT_HELD: Readonly<Record<string, string>> = {
  "chat.message_person": "a message to a teammate in this company, not to the person a matter is about",
  "calendar.create_event": "an invitation, not a message; invitations outside are a known limit of ticket 630",
  "google.calendar.create_event": "as calendar.create_event",
  "google.calendar.update_event": "as calendar.create_event",
  "ms.calendar.create_event": "as calendar.create_event",
  "ms.calendar.update_event": "as calendar.create_event",
  "connectors.run": "another program's own action: what it sends and to whom can not be read from the call",
  "computers.chrome.send": "a press in a browser: the person it reaches can not be read from the call",
  "computers.chrome.send_pay": "as computers.chrome.send",
  "computers.chrome.send_delete": "as computers.chrome.send",
  "computers.chrome.upload": "a file put into a web page: who it reaches can not be read from the call",
  "engine.mcp.call": "as connectors.run",
  "esign.send": "a signing request about one document, sent once by the module that owns it",
  "email_builder.send_test": "a test copy to the person making the email",
  "mail.setup.test_send": "a test while a mailbox is set up",
  "notifications.send": "a notice to members of this company",
  "reports.send_to_vyre": "a report to the makers of Vyre, not to a person a matter is about",
  "stripe.invoice.send": "Stripe sends one stored invoice",
  "automations.http_send": "a call to another program, not a message to a person",
  "webhooks.send_delivery": "as automations.http_send",
};

export const holdsMatter = (cap: string, depth: number): boolean => HELD_SENDS.has(cap) || (depth === 0 && PROVIDER_SENDS.has(cap));

/** The subject as two messages about one thing would share it: no Re or Fwd, no case, single spaces. A text message has none. */
export const subjectKey = (subject: unknown): string =>
  typeof subject === "string"
    ? subject.toLowerCase().replace(/^(\s*(re|fw|fwd|aw|sv)\s*:)+/, "").replace(/\s+/g, " ").trim()
    : "";

/** An email address in lower case, or a phone number as its digits. */
export const addressKey = (address: string): string => {
  const a = address.trim().toLowerCase();
  return a.includes("@") ? a.replace(/\.+$/, "") : a.replace(/[^0-9]/g, "");
};

export interface Matter {
  /** Every address or number the message goes to, copies and hidden copies too. */
  to: string[];
  subjects: string[];
  /** When it is put off to. */
  sendAt?: number;
}

const addresses = (list: unknown): string[] =>
  (Array.isArray(list) ? list : [list]).flatMap((x) => {
    const a = typeof x === "string" ? x : (x as { address?: unknown } | null | undefined)?.address;
    return typeof a === "string" && a.trim() !== "" ? [a] : [];
  });

/** The matter as a call names it, for sends whose input is what goes out. */
export function namedMatter(input: unknown): Matter {
  const i = (input ?? {}) as { to?: unknown; cc?: unknown; bcc?: unknown; subject?: unknown; sendAt?: unknown };
  return {
    to: [...addresses(i.to), ...addresses(i.cc), ...addresses(i.bcc)],
    subjects: [subjectKey(i.subject)],
    ...(typeof i.sendAt === "number" ? { sendAt: i.sendAt } : {}),
  };
}

/** The line on a card that somebody else writes to this person: the door puts it on a new card, the gate works it out again whenever it draws the card anew. */
export const writingLine = (who: string, to: string): string => `${who} is writing, or wrote in the last day, to ${to}.`;
export const ITSELF = "This agent, in another chat,";
export const SOMEONE = "Someone else here";
