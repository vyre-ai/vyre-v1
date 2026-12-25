// The push service (team/v1/DESIGN-IPHONE-NOTIFICATIONS.md): the only holder of Apple's key. It passes a locked packet from a customer's server to a phone and writes the only words in clear itself.
// It keeps no packet and logs nothing. A phone takes a ticket here for one server; that server sends with the ticket, signing the exact text it sends.
import { realClock } from "../../kernel/src/clock/index.ts";
import { APNS_KINDS, sendToApple, type AppleEnv, type Io } from "./apple.ts";
import { fromB64url, openTicket, sealTicket, sha256, toB64url, verifySigned, type Ticket } from "./ticket.ts";

export { PhoneSlot } from "./phone-slot.ts";

export interface Env extends AppleEnv {
  /** 32 random bytes, base64url: what tickets are locked with */
  TICKET_KEY: string;
  PHONES: {
    idFromName(name: string): unknown;
    get(id: never): { fetch(url: string, init: RequestInit): Promise<Response> };
  };
  /** Cloudflare's rate limiter, when bound */
  LIMITER?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

const MAX_BODY = 8192;
const MAX_SKEW_MS = 5 * 60_000;
const MAX_PACKET = 3000;

const TOKEN = /^[0-9a-f]{64,200}$/;
const KEY = /^[A-Za-z0-9_-]{43}$/;
const NONCE = /^[A-Za-z0-9_-]{16,64}$/;
const B64 = /^[A-Za-z0-9_-]+$/;
const COLLAPSE = /^[A-Za-z0-9_-]{1,64}$/;

const reply = (status: number, body: Record<string, unknown>): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const bad = (): Response => reply(400, { error: "bad_request" });

type Fields = Record<string, unknown>;
type Phone = { token: string; env: Ticket["env"]; server: string };

const object = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);
const only = (o: Fields, names: string[]): boolean => Object.keys(o).every((k) => names.includes(k));

/** The object a text holds, or null. */
const parse = (text: string): Promise<Fields | null> =>
  new Response(text).json().then(
    (v: unknown) => (object(v) ? v : null),
    () => null,
  );

/** What a phone says about itself: its token, which of Apple's two services it uses, and the server. */
function phoneOf(body: Fields): Phone | null {
  const { token, env, server } = body;
  if (!only(body, ["token", "env", "server"])) return null;
  if (typeof token !== "string" || !TOKEN.test(token) || typeof server !== "string" || !KEY.test(server)) return null;
  // one key, one spelling: a second spelling of the same bytes would get a second live ticket
  if (toB64url(fromB64url(server)) !== server) return null;
  return env === "production" || env === "sandbox" ? { token, env, server } : null;
}

async function slot(
  env: Env,
  phone: { env: string; token: string },
  op: Fields,
): Promise<{ status: number; body: Fields }> {
  const id = env.PHONES.idFromName(await sha256(`${phone.env}\n${phone.token}`));
  const res = await env.PHONES.get(id as never).fetch("https://phone/op", { method: "POST", body: JSON.stringify(op) });
  return { status: res.status, body: (await res.json()) as Fields };
}

async function limited(env: Env, key: string): Promise<boolean> {
  return env.LIMITER ? !(await env.LIMITER.limit({ key })).success : false;
}

async function ticketFor(env: Env, body: Fields, from: string): Promise<Response> {
  const phone = phoneOf(body);
  if (!phone) return bad();
  if (await limited(env, `ticket ${from}`)) return reply(429, { error: "slow_down" });
  const id = crypto.randomUUID();
  await slot(env, phone, { op: "open", server: phone.server, id });
  return reply(200, { ticket: await sealTicket(env.TICKET_KEY, { ...phone, id }) });
}

type Signed = { fields: Fields; ticket: Ticket; nonce: string; at: number };

/** A message signed by the server its ticket names, fresh enough to act on; otherwise the refusal. */
async function fromServer(env: Env, path: string, body: Fields, now: number): Promise<Signed | Response> {
  const { message, signature } = body;
  if (!only(body, ["message", "signature"]) || typeof message !== "string" || typeof signature !== "string")
    return bad();
  const fields = await parse(message);
  if (!fields || typeof fields.ticket !== "string") return bad();
  const ticket = await openTicket(env.TICKET_KEY, fields.ticket);
  if (!ticket) return reply(403, { error: "refused" });
  if (!(await verifySigned(fromB64url(ticket.server), fromB64url(signature), `vyre-push-v1\n${path}\n${message}`)))
    return reply(403, { error: "refused" });
  const { at, nonce } = fields;
  if (typeof at !== "number" || typeof nonce !== "string" || !NONCE.test(nonce)) return bad();
  if (Math.abs(now - at) > MAX_SKEW_MS) return reply(409, { error: "stale" });
  return { fields, ticket, nonce, at };
}

/** What a server may ask for. Anything else, its own words above all, refuses the whole message. */
function noticeOf(fields: Fields): { packet?: string; kind: string; collapse?: string; badge?: number } | null {
  const { packet, kind = "open", collapse, badge } = fields;
  if (!only(fields, ["ticket", "at", "nonce", "packet", "kind", "collapse", "badge"])) return null;
  if (packet !== undefined && (typeof packet !== "string" || packet.length > MAX_PACKET || !B64.test(packet)))
    return null;
  if (typeof kind !== "string" || !APNS_KINDS.includes(kind)) return null;
  if (collapse !== undefined && (typeof collapse !== "string" || !COLLAPSE.test(collapse))) return null;
  if (badge !== undefined && (typeof badge !== "number" || !Number.isInteger(badge) || badge < 0 || badge > 9999))
    return null;
  return { packet, kind, collapse, badge };
}

async function send(env: Env, body: Fields, io: Io): Promise<Response> {
  const m = await fromServer(env, "/v1/send", body, io.now());
  if (m instanceof Response) return m;
  const notice = noticeOf(m.fields);
  if (!notice) return bad();
  const { server, id } = m.ticket;
  if (await limited(env, `send ${server}`)) return reply(429, { error: "slow_down" });
  const admitted = await slot(env, m.ticket, {
    op: "admit",
    server,
    id,
    nonce: m.nonce,
    until: m.at + MAX_SKEW_MS,
    now: io.now(),
  });
  if (admitted.status !== 200) return reply(admitted.status, admitted.body);
  const answer = await sendToApple(env, io, m.ticket, notice);
  if (answer === "not_set_up") return reply(503, { error: "not_set_up" });
  if (answer === "failed") return reply(502, { error: "apple_refused" });
  if (answer === "ok") return reply(200, { sent: true });
  await slot(env, m.ticket, { op: "close", server, id });
  return reply(200, { sent: false, dead: true });
}

/** Ended by the server the ticket names (a signed message), or by the phone itself (it alone holds its token). A ticket on its own ends nothing. */
async function end(env: Env, body: Fields, io: Io, from: string): Promise<Response> {
  // an invented phone costs a record of its own, so this is limited before anything is touched
  if (await limited(env, `end ${from}`)) return reply(429, { error: "slow_down" });
  if ("message" in body) {
    const m = await fromServer(env, "/v1/end", body, io.now());
    if (m instanceof Response) return m;
    await slot(env, m.ticket, { op: "close", server: m.ticket.server, id: m.ticket.id });
    return reply(200, { ended: true });
  }
  const phone = phoneOf(body);
  if (!phone) return bad();
  await slot(env, phone, { op: "close", server: phone.server });
  return reply(200, { ended: true });
}

export async function handle(req: Request, env: Env, io: Io): Promise<Response> {
  if (req.method !== "POST") return reply(405, { error: "bad_request" });
  const text = await req.text();
  const body = text.length > MAX_BODY ? null : await parse(text);
  if (!body) return bad();
  const path = new URL(req.url).pathname;
  const from = req.headers.get("cf-connecting-ip") ?? "unknown";
  if (path === "/v1/ticket") return ticketFor(env, body, from);
  if (path === "/v1/send") return send(env, body, io);
  if (path === "/v1/end") return end(env, body, io, from);
  return reply(404, { error: "not_found" });
}

export default {
  // standard-ok: Cloudflare reads a Worker through its default export
  fetch: (req: Request, env: Env): Promise<Response> =>
    handle(req, env, { now: realClock.now, fetch: (url, init) => fetch(url, init) }),
};
