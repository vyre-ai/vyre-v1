// forms: what a booking does after it is saved (spec 2.11 Booking pages): the confirmation mail to the visitor, and telling the host when something did not happen.
// The page is public and anyone can type any address, so the mail carries only the host's own page name and the time, never what the visitor typed.

import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { isRec, rateLimit, str } from "../projections.ts";
import { mayPublisher, plain } from "./publisher.ts";

const NOTICE_EVERY_MS = 12 * 60 * 60_000;
const HOUR = 60 * 60_000;
/** A stranger chooses where this mail goes, so it is capped: to one address, and for all booking pages together. Above a cap the booking stands and no mail goes. */
const PER_ADDRESS_PER_HOUR = 3;
const ALL_PER_HOUR = 30;

/** The Space's own address to send from: a service or shared mailbox on a verified sending domain. A person's own mailbox is never used by a public page. */
async function sender(ctx: Ctx, publisher: string | null): Promise<string | null> {
  if (!publisher) return null;
  const listOf = (v: unknown, key: string): Record<string, unknown>[] => {
    const l = isRec(v) ? v[key] : undefined;
    return Array.isArray(l) ? l.filter(isRec) : [];
  };
  const domains = listOf(await ctx.call("mail.domain.list", {}), "domains");
  const verified = new Set(domains.filter((d) => d.verified === true).map((d) => str(d.name).toLowerCase()));
  for (const kind of ["service", "shared"]) {
    const boxes = listOf(await ctx.call("mail.mailbox.list", { kind, scope: "all" }), "mailboxes");
    const perm = kind === "shared" ? "comms.shared_send" : null;
    const box = boxes.find(
      (b) => verified.has((str(b.address).split("@")[1] ?? "").toLowerCase()) && mayPublisher(ctx, publisher, { perm, level: "use" }, "mailbox", str(b.id)),
    );
    if (box) return str(box.id);
  }
  return null;
}

export interface Booked {
  bookingId: string;
  page: string;
  publisher: string | null;
  hostId: string;
  email: string;
  startsAt: number;
  minutes: number;
  tz: string;
  /** booked on the public page: see bookings.ts */
  visitor: boolean;
}

async function hostName(ctx: Ctx, hostId: string): Promise<string | null> {
  try {
    const r = await ctx.call("access.principals.get", { principal: { kind: "person", id: hostId } });
    const p = isRec(r) && isRec(r.principal) ? r.principal : {};
    return typeof p.name === "string" && p.name.trim() !== "" ? p.name.trim() : null;
  } catch {
    return null; // the mail goes without the name
  }
}

/** Null only when the mail was taken for sending, else why not, in words for the host. The visitor is never told a mail is coming when none is. */
export async function sendConfirmation(ctx: Ctx, b: Booked): Promise<string | null> {
  const when = new Intl.DateTimeFormat("en-GB", {
    timeZone: b.tz,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(b.startsAt));
  try {
    const mailboxId = await sender(ctx, b.publisher);
    if (!mailboxId) return "The person who published this page has no shared address they may send from. Add a sending domain and a shared address in Console, Comms.";
    try {
      rateLimit(ctx, "booking_mail", b.email.toLowerCase(), PER_ADDRESS_PER_HOUR, HOUR);
      rateLimit(ctx, "booking_mail_all", "all", ALL_PER_HOUR, HOUR);
    } catch {
      return "Too many confirmations went out in the last hour, so this one was held back.";
    }
    const host = await hostName(ctx, b.hostId);
    // for a visitor, publishing the page is the yes to this one mail; a signed-in caller (an agent above all) waits for a person as usual
    const res = await ctx.call("mail.send", {
      mailboxId,
      route: "space_domain",
      to: [{ address: b.email }],
      subject: `Your booking: ${plain(b.page)}`,
      text: `You are booked.\n\n${plain(b.page)}${host && plain(host, "") ? ` with ${host}` : ""}\n${when} (${b.tz})\n${b.minutes} minutes`,
      idempotencyKey: `forms.booking_mail:${b.bookingId}`,
    }, b.visitor ? { gate: "admin_only" } : {});
    const status = isRec(res) ? res.status : undefined;
    return status === "sent" || status === "queued" ? null : "The mail was not sent. It may be waiting in Home for a yes, or the address may refuse mail.";
  } catch (e) {
    ctx.log.warn("forms: the booking confirmation was not sent", {
      booking: b.bookingId,
      error: e instanceof Error ? e.message : String(e),
    });
    return "The mail could not be sent.";
  }
}

/** A task for the host. One per page, kind of trouble and half day, so a busy page does not bury them. */
export async function tellHost(
  ctx: Ctx,
  o: { formId: string; host: string; what: "mail" | "calendar"; title: string; summary: string },
): Promise<void> {
  try {
    await ctx.call("tasks.create", {
      idempotencyKey: `forms.booking_${o.what}:${o.formId}:${Math.floor(ctx.now() / NOTICE_EVERY_MS)}`,
      title: o.title,
      summary: o.summary,
      assigned: { kind: "person", id: o.host },
      source: { kind: "manual", id: o.formId },
    });
  } catch (e) {
    ctx.log.warn("forms: could not tell the host of a booking", {
      form: o.formId,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
