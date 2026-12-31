// Push (spec 2.24, 3.11; ARCH 7.11): device tokens, the one-device rule, and the content-free payload.
// A push carries the Space name ("Northwind needs you"), a deep link and the action keys of an approve-in-one-tap category, and nothing else: no title, body, name or value of the item.
// The host hands the module its APNs/FCM transport and its view of the computer's idle time through setPushPort at boot; with no port wired a push is recorded as not pushed and the row still lands in the app.
import { raise, meOf, render, clean } from "../projections.ts";
import type { KindDef, NotifCtx, Row } from "../projections.ts";
import { DEFAULT_PUSH_IDLE_MINUTES } from "../projections.ts";
import { codeOf } from "../../../lib/words/terms.ts";

export type Platform = "ios" | "android" | "mac" | "windows" | "web";
export interface PushMessage {
  device: string;
  platform: Platform;
  token: string;
  /** the key an iPhone made for this server; the host locks the words with it */
  key?: string;
  /** the notification this is about */
  id?: string;
  /** the only text of a push: the kind's pushTitle with the Space name filled in */
  title: string;
  deepLink: string;
  /** collapse id: a repeat replaces the earlier push on the device */
  tag: string;
  /** set when the kind has inline actions: the phone shows them as an action category that calls the listed capabilities with a device-bound token */
  category?: "needs_you";
  actions?: { key: string; cap: string }[];
}
export interface NoticeEmail {
  to: string;
  subject: string;
  line: string;
  open: { kind: string; id: string };
  key: string;
}
export interface PushPort {
  /** "gone" means the platform said the token is dead; the module drops it. */
  send(msg: PushMessage): Promise<"ok" | "gone">;
  service?: { url: string; server: string };
  /** Milliseconds since the person last used a computer (app open counts as 0); undefined when no computer session is open. */
  computerIdleMs?(person: string): Promise<number | undefined>;
  /** Whether the device still has a live session of this person. A throw means it cannot be told: nothing is pushed to it and its token is kept. */
  signedIn?(person: string, device: string): Promise<boolean>;
  spaceName?(space: string): Promise<string | undefined> | string | undefined;
  idleMinutes?(): number;
  /** One email backstop (4 hours after an approval waits); the module calls it once per approval. */
  /** The email transport: answers what became of it ("sent" or why not); an older transport that answers nothing sent it. A throw is a failure to try again. */
  // The message is fixed copy per kind (rules.ts emailCopy): a subject and one line, never words a caller wrote. `open` is the place or thing its one link opens; the host builds the link
  // with the Space's own address and puts the Space's name in the subject.
  email?(msg: NoticeEmail): Promise<void | "sent" | "no_mailbox" | "no_address" | "suppressed" | "held">;
  /** An email given up on after its tries, for the host's log (admins are told in their Inbox by this module). */
  gaveUp?(msg: { to: string; kind: string }): Promise<void>;
}
let port: PushPort | null = null;
/** Called by the host at boot (null at shutdown and in tests). */
export function setPushPort(p: PushPort | null): void {
  port = p;
}
export const pushPort = (): PushPort | null => port;

const PLATFORMS = new Set(["ios", "android", "mac", "windows", "web"]);
const PHONES = new Set(["ios", "android"]);
const SCOPE = "notifications.push";

function storeToken(ctx: NotifCtx, token: string): string {
  if (!ctx.seal) return JSON.stringify({ plain: token });
  return JSON.stringify({ sealed: ctx.seal.seal(new TextEncoder().encode(token), SCOPE) });
}
function openToken(ctx: NotifCtx, stored: string): string | undefined {
  try {
    const v = JSON.parse(stored) as { plain?: string; sealed?: { keyId: string; nonce: string; bytes: string } };
    if (typeof v.plain === "string") return v.plain;
    if (v.sealed && ctx.seal) return new TextDecoder().decode(ctx.seal.unseal(v.sealed));
  } catch {
    /* a token we cannot read is as good as gone */
  }
  return undefined;
}

export async function pushRegister(
  ctx: NotifCtx,
  input: { device: string; platform: string; token: string; key?: string },
): Promise<{ registered: boolean }> {
  if (!PLATFORMS.has(input.platform))
    raise(ctx, "validation.bad_input", "That platform cannot receive pushes.", { errors: ["/platform: unknown"] });
  const token = input.token.trim();
  if (!token || token.length > 4096)
    raise(ctx, "validation.bad_input", "The push token is empty or too long.", {
      errors: ["/token: 1 to 4096 characters"],
    });
  // a key is 32 bytes; the token it travels with is stored beside it on one line each
  if (input.key !== undefined && (!/^[A-Za-z0-9_-]{43}$/.test(input.key) || token.includes("\n")))
    raise(ctx, "validation.bad_input", "That phone key is not one.", { errors: ["/key: 32 bytes, base64url"] });
  // or anyone could name another person's device and take its pushes over
  if (ctx.device !== input.device)
    raise(ctx, "permission.no_grant", "A device can only register itself for pushes.");
  const person = meOf(ctx);
  // a device belongs to whoever signed in on it last: the row is replaced, never shared
  ctx.db.run(
    `INSERT INTO notifications_push (device, person, platform, token, registered_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(device) DO UPDATE SET person = excluded.person, platform = excluded.platform, token = excluded.token, registered_at = excluded.registered_at`,
    input.device,
    person,
    input.platform,
    storeToken(ctx, input.key === undefined ? token : `${token}\n${input.key}`),
    ctx.now(),
  );
  // the event names the device and platform; the token value is never in it
  ctx.emit(
    "notification.push_registered",
    `entity/${input.device}`,
    { person, device: input.device, platform: input.platform },
    { vis: "owner" },
  );
  return { registered: true };
}

/** What a phone needs before it can ask for a ticket. Empty on a server with no push service set. */
export async function pushServer(): Promise<{ url?: string; server?: string }> {
  return { ...(port?.service ?? {}) };
}

export async function pushUnregister(ctx: NotifCtx, input: { device: string }): Promise<{ removed: boolean }> {
  const r = ctx.db.run("DELETE FROM notifications_push WHERE device = ? AND person = ?", input.device, meOf(ctx));
  return { removed: r.changes > 0 };
}

const slug = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

/** The whole push for a notification. Nothing from the row's title or body goes in. */
export function buildPush(
  row: Row,
  def: KindDef,
  spaceName: string,
): Omit<PushMessage, "device" | "platform" | "token"> {
  const deepLink = row.subject
    ? `vyre://${encodeURIComponent(row.subject.type)}/${encodeURIComponent(row.subject.id)}`
    : `vyre://${row.place}`;
  const title = render(def.pushTitle ?? "{{space}} needs you", { space: spaceName });
  return clean({
    title,
    deepLink,
    tag: (row.collapseKey ?? row.id).slice(0, 120),
    ...(def.actions.length
      ? { category: "needs_you" as const, actions: def.actions.map((a) => ({ key: codeOf(a.label) ?? slug(a.label), cap: a.cap })) }
      : {}),
  }) as Omit<PushMessage, "device" | "platform" | "token">;
}

/** One device at a time: the computer while the person is on it, the phone after the idle time, the computer's own token only when there is no phone. */
export async function deliverPush(
  ctx: NotifCtx,
  person: string,
  row: Row,
  def: KindDef,
): Promise<{ pushed: boolean; device?: string }> {
  const p = port;
  if (!p) return { pushed: false };
  const idleMs = p.computerIdleMs ? await p.computerIdleMs(person).catch(() => undefined) : undefined;
  const idleNeeded = (p.idleMinutes?.() ?? DEFAULT_PUSH_IDLE_MINUTES) * 60_000;
  if (idleMs !== undefined && idleMs < idleNeeded) return { pushed: false }; // the app is open: the banner is the notification
  const devices = ctx.db.all(
    "SELECT device, platform, token FROM notifications_push WHERE person = ? ORDER BY registered_at DESC, device",
    person,
  ) as { device: string; platform: Platform; token: string }[];
  const phonesFirst = [...devices.filter((d) => PHONES.has(d.platform)), ...devices.filter((d) => !PHONES.has(d.platform))];
  let target: (typeof devices)[number] | undefined;
  for (const d of phonesFirst) {
    // "unknown": the check failed, so nothing is pushed there and the token is kept
    const live = p.signedIn
      ? await p.signedIn(person, d.device).then(
          (yes) => (yes ? "in" : "out"),
          () => "unknown" as const,
        )
      : "in";
    if (live === "in") {
      target = d;
      break;
    }
    if (live === "out") ctx.db.run("DELETE FROM notifications_push WHERE device = ?", d.device);
  }
  if (!target) return { pushed: false };
  const [token, key] = (openToken(ctx, target.token) ?? "").split("\n");
  if (!token) {
    ctx.db.run("DELETE FROM notifications_push WHERE device = ?", target.device);
    return { pushed: false };
  }
  const name = (await p.spaceName?.(ctx.space)) ?? "Vyre";
  try {
    const res = await p.send({ device: target.device, platform: target.platform, token, ...(key ? { key, id: row.id } : {}), ...buildPush(row, def, name) });
    if (res === "gone") {
      ctx.db.run("DELETE FROM notifications_push WHERE device = ?", target.device);
      return { pushed: false };
    }
    return { pushed: true, device: target.device };
  } catch (e) {
    ctx.log?.warn("push transport failed", (e as Error).message);
    return { pushed: false };
  }
}
