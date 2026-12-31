// A mail written by hand, as the computer's Mail window and the phone's Mail screen both send it.
export interface NewMail { addr: string; subj: string; body: string }

export const addresses = (s: string): string[] => s.split(/[,;\s]+/).filter(Boolean);

/** Why it can not be sent as it stands, or null when it can. */
export function notReady(m: NewMail): string | null {
  const to = addresses(m.addr);
  if (!to.length || !to.every((a) => /^[^@<>]+@[^@<>]+$/.test(a))) return "Write the address it goes to.";
  return m.subj.trim() || m.body.trim() ? null : "Write a subject or a message first.";
}

export const NO_MAILBOX = "No mailbox of yours is connected, so this can not be sent.";
export const DID_NOT_SEND = "This did not send. Your words are still here.";

/** The same words to the same people keep one key, so a second try can not send twice; changed words are a new send. */
export const sameMail = (m: NewMail): string => [m.addr, m.subj, m.body].join("\n");

export const newMailInput = (m: NewMail, mailboxId: string, key: string): { id: string; to: string; body: string; channel: "mail"; key: string; address: string; subject: string; send: { mailboxId: string } } =>
  ({ id: "c1", to: "", body: m.body, channel: "mail", key, address: m.addr, subject: m.subj, send: { mailboxId } });
