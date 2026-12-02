// @ts-check
// Phone access (DESIGN-computers, "Phone access through vyre.run"): a person claims <name>.vyre.run once; their box keeps its outbound link to this relay; the relay answers
// https://<name>.vyre.run with a small static shell (relay/client/shell) that the phone's browser runs. The shell dials /v1/device itself and speaks Noise IK to the box key
// the person's own link carried in its fragment, so this Worker routes bytes and never opens a frame. It holds a name, a route id and a nickname, nothing else.
//
// Pieces here:
//   HostSlot      one Durable Object per name (`hn:<name>`): the route that holds it, the box's nickname, and a tombstone once released (only the same route can take it back).
//   hostControl   what a box's control socket may say about its name: host.claim, host.release, host.status. Called from RouteRelay.onTicket.
//   onHost        the gateway: the shell for a claimed name, "is asleep" when its box is offline, the old redirect for a name nobody claimed here.
//   onDoor        `/mcp` and the OAuth addresses of a claimed name: the door for outside agents, the one path that carries a credential.
//   onPublic      `/p/*` of a claimed name, the one thing that is not the shell: visitors with no session reach the Space's forms and sites through the box's control socket, in an opaque origin.
// No dependencies; WebCrypto and the runtime only.

export const PHONE = Object.freeze({
  /** a name: letters, digits and single dashes, starting with a letter (the same shape names.vyre.run holds) */
  nameRe: /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/,
  /** characters of the nickname shown on the asleep page */
  labelMax: 40,
  /** claims one route may make in a day (a typo and a retry, not a name hunt) */
  claimsPerDay: 10,
  /** the answer to a claim is cached nowhere; the names directory is asked once per new name */
  zone: "vyre.run",
  /** other computers of one Personal Space a name can send a phone to */
  members: 8,
});

/**
 * The public path of a claimed name: `/p/*` reaches the Space's own route over the box's control socket, for a visitor with no session (a form, a site). It shares an origin with the phone app, so nothing
 * that identifies a person crosses, and the page gets an opaque origin: requests keep only the headers in REQUEST_KEEP (no Cookie, no Authorization), responses keep only those in RESPONSE_KEEP (no
 * Set-Cookie, nothing the browser applies to the whole origin), and every answer carries the sandbox policy below, without allow-same-origin.
 */
export const PUBLIC = Object.freeze({
  /** a request body, whole */
  maxBody: 8 << 20,
  /** a response body, whole */
  maxResponse: 32 << 20,
  /** bytes of body in one control-socket message; base64 of this stays under the relay's frame limit */
  chunk: 384 << 10,
  /** a tool call can run longer than a page: the box holds the same line (host/src/seams/relay.ts) */
  doorTimeoutMs: 120_000,
  perMinute: 600,
  ipPerMinute: 120,
  concurrent: 32,
  timeoutMs: 30_000,
  sandbox: "sandbox allow-scripts allow-forms allow-popups allow-downloads",
});
const REQUEST_KEEP = new Set([
  "accept",
  "accept-language",
  "content-type",
  "if-modified-since",
  "if-none-match",
  "range",
  "user-agent",
  "x-file-name",
]);
const RESPONSE_KEEP = new Set([
  "accept-ranges",
  "cache-control",
  "content-disposition",
  "content-encoding",
  "content-language",
  "content-length",
  "content-range",
  "content-security-policy",
  "content-type",
  "etag",
  "expires",
  "last-modified",
  "retry-after",
  "vary",
]);

/**
 * The door for outside agents: an MCP client talks to `/mcp` and signs in at the OAuth addresses, as plain HTTPS, because that is what every MCP client speaks. This is the one path where the relay carries a credential: the access
 * token in Authorization crosses this Worker in the clear, in memory only, never logged, on `/mcp` and nowhere else. An outside agent's token is short lived and bound to this address. Everything else here stays as it is on `/p/`:
 * no Cookie, no Set-Cookie, and only the paths below. A browser's sign-in to Vyre never comes this way: the page on this door takes no password.
 */
export const DOOR =
  /^\/(?:mcp|oauth\/(?:authorize|register|token|wait)|\.well-known\/oauth-(?:protected-resource(?:\/mcp)?|authorization-server))$/;
/**
 * A web request trigger: POST /hooks/automation/<id>/<secret> and that exact shape only (host/src/seams/relay.ts HOOK and host/src/routes/webhooks.ts AUTOMATION_PATH say the same). It is a new way in
 * from the internet, so it is narrow: POST only, no query, a body of 1 MB at most, only content-type and an idempotency key reach the box, and a Space takes 120 a minute, one hook 30 and one visitor 20 on one hook
 * (the route object counts them, alongside the per-visitor limit every public request has). A rate limit answers 429 with Retry-After (it says nothing about whether an id or secret is valid,
 * and some senders turn an endpoint off after repeated 404s); every other refusal is the same bare 404, and the path, which carries the secret, is never logged.
 */
export const HOOK = /^\/hooks\/automation\/(aut_[a-z0-9]{1,64})\/[A-Za-z0-9_-]{8,200}$/;
export const HOOKS = Object.freeze({
  maxBody: 1 << 20,
  perMinute: 120,
  perHookPerMinute: 30,
  perVisitorPerMinute: 20,
  refusedPerVisitor: 20,
});
const DOOR_KEEP = new Set([...REQUEST_KEEP, "mcp-session-id", "mcp-protocol-version", "origin", "last-event-id"]);
const DOOR_BACK = new Set([
  ...RESPONSE_KEEP,
  "www-authenticate",
  "mcp-session-id",
  "location",
  "allow",
  "x-frame-options",
  "x-content-type-options",
  "x-robots-tag",
  "referrer-policy",
  "cross-origin-opener-policy",
  "access-control-allow-origin",
  "access-control-allow-methods",
  "access-control-allow-headers",
  "access-control-max-age",
]);

/**
 * The artifact host, `<name>-a.vyre.run`: its own origin, apart from the app's. It serves two kinds of path and nothing else: the one-time code `/x/<code>` (which sets the artifact session) and an artifact's own address `/sit_.../`.
 * It is the one place a Cookie goes to the box and a Set-Cookie comes back, and the cookie is host-only, HttpOnly, Secure and SameSite=Lax, so the app's origin never sees it. The page stays sandboxed (no allow-same-origin).
 */
export const ARTIFACT_HOST = /^\/(?:x\/[0-9a-f]{48}\/?|sit_[a-z0-9]{1,64}(?:\/|$))/;
/** A name that ends in `-a` would collide with another name's artifact host, so none is claimed. */
export const ARTIFACT_SUFFIX = "-a";
/**
 * A service host, `<name>-<slug>.vyre.run`: a Site that points at an approved service on the box, opened by Vyre's own sign-in (lib/service-host.ts). It is an app with its own cookies and root-absolute
 * paths, so it has an origin of its own and every path of it goes to the box, which asks for the session on each request. It is one label, so the zone's wildcard certificate covers it. The Space registers
 * its slugs over its control socket (host.service): that makes `<name>-<slug>` a label of its own in the names (nobody else can claim it, and a slug is refused where that label is a claimed name), and the
 * gateway resolves a label to an exact claimed name first, and otherwise to the Space that registered it.
 */
export const SERVICE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** What a service host may carry, apart from the public path: a request body and an answer are held whole by the relay, so they are bounded; it has a budget of its own so an app's many assets do not spend the public path's. */
export const SERVICE = Object.freeze({
  maxBody: 32 << 20,
  maxResponse: 96 << 20,
  perMinute: 6000,
  ipPerMinute: 1500,
  concurrent: 64,
  timeoutMs: 120_000,
  methods: new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]),
});
const SERVICE_REQUEST_KEEP = new Set([
  ...REQUEST_KEEP,
  "authorization",
  "cache-control",
  "if-match",
  "if-unmodified-since",
  "origin",
  "pragma",
  "referer",
  "x-requested-with",
]);
const SERVICE_REQUEST_PREFIX = ["next-", "rsc", "x-nextjs-", "x-csrf", "x-xsrf", "sec-fetch-"];
const SERVICE_RESPONSE_KEEP = new Set([
  ...RESPONSE_KEEP,
  "link",
  "location",
  "permissions-policy",
  "referrer-policy",
  "x-content-type-options",
  "x-frame-options",
]);

/** Hosts that are infrastructure, never a person's phone address. The names directory refuses most of these too; this is the gateway's own fence. */
/** The labels the deploy fenced from the zone's own records (edge.mjs writes them to the FENCE_HOSTS secret): every host that exists, whatever the static list says. @param {any} env */
export function fenceOf(env) {
  const raw = typeof env.FENCE_HOSTS === "string" ? env.FENCE_HOSTS : "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export const INFRA = Object.freeze(
  new Set([
    "names",
    "app",
    "api",
    "www",
    "relay",
    "acme",
    "mail",
    "docs",
    "status",
    "web",
    "reports",
    "escrow",
    "edge",
    "vyre",
    "phone",
    "setup",
    // the hosts that exist in the zone today and are not Workers; a claim also checks live DNS (dnsTaken), so a host added later is fenced too
    "dl",
    "prototype",
    "tracker",
    "tess",
    "updates",
    "freemanwine",
    "vyreqa-lab7",
  ]),
);

/** /__vyre/info.json holds nothing private (a name, its nickname, its route id, whether it is awake: all of it what the name's own page already gets), so any page may read it. */
const INFO_CORS = { "access-control-allow-origin": "*" };

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });

/** A nickname safe to show: no control characters, no bidi marks, trimmed. @param {unknown} s */
export function cleanLabel(s) {
  return String(s ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, " ")
    .replace(/ {2,}/g, " ")
    .trim()
    .slice(0, PHONE.labelMax);
}

/** @param {string} s */
const esc = (s) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c);

/**
 * What the Worker does with this request's host:
 *  - `{ name }`: a phone address, `<name>.vyre.run`, one label of a usable shape that is not infrastructure;
 *  - `{ pass: true }`: any other host under the zone that reached the wildcard route (a download bucket, a site, a tunnel) and belongs to its own origin;
 *  - null: the relay itself, or a host outside the zone.
 * A staging Worker names one host and one name (STAGE_HOST, STAGE_NAME) so the whole path runs without a wildcard record.
 * @param {URL} url @param {any} env @returns {{ name: string } | { pass: true } | null}
 */
export function gatewayOf(url, env) {
  const host = url.hostname.toLowerCase();
  if (env.STAGE_HOST && env.STAGE_NAME) {
    // the staging host is also the relay's own address: its sockets and health check are the relay's, everything else is the one name's
    if (url.pathname === "/health" || url.pathname.startsWith("/v1/")) return null;
    return host === String(env.STAGE_HOST).toLowerCase() && PHONE.nameRe.test(String(env.STAGE_NAME))
      ? { name: String(env.STAGE_NAME) }
      : null;
  }
  const zone = String(env.HOST_ZONE || PHONE.zone).toLowerCase();
  if (!host.endsWith(`.${zone}`) || host === String(env.RELAY_HOST || `relay.${zone}`).toLowerCase()) return null;
  const label = host.slice(0, -(zone.length + 1));
  if (label.endsWith(ARTIFACT_SUFFIX)) {
    const base = label.slice(0, -ARTIFACT_SUFFIX.length);
    return PHONE.nameRe.test(base) && !INFRA.has(base) && !fenceOf(env).has(base)
      ? { name: base, artifact: true }
      : { pass: true };
  }
  return PHONE.nameRe.test(label) && !INFRA.has(label) && !fenceOf(env).has(label) ? { name: label } : { pass: true };
}

/** @param {any} env @param {string} name */
const slotOf = (env, name) => env.HOSTS.get(env.HOSTS.idFromName(`hn:${name}`));

/**
 * One name. Keys: `h` = { route, label, at, released? }. Requests run one at a time, so a check and a write cannot interleave.
 * A released name is a tombstone: the route that held it can take it again, nobody else, ever.
 */
export class HostSlot {
  /** @param {any} ctx @param {any} env */
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  /** @param {Request} request */
  async fetch(request) {
    const url = new URL(request.url);
    const cur = (await this.ctx.storage.get("h")) || null;
    // a label a Space registered for one of its service sites (host.service): not a name anyone can claim, and the gateway sends it to that Space
    const svc = (await this.ctx.storage.get("svc")) || null;
    if (request.method === "GET" && url.pathname === "/info") {
      if (!cur && svc && !svc.released) return json(200, { service: { of: svc.of, route: svc.route } });
      return json(
        200,
        cur
          ? {
              route: cur.route,
              label: cur.label,
              released: Boolean(cur.released),
              members: Array.isArray(cur.members) ? cur.members : [],
              ...(cur.kind === "server" ? { kind: "server" } : {}),
            }
          : {},
      );
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return json(400, { error: "bad request" });
    }
    const route = String((body && body.route) || "");
    if (request.method === "PUT" && url.pathname === "/svc-claim") {
      const of = String((body && body.of) || "");
      if (cur && !cur.released) return json(200, { status: "taken" });
      if (svc && !svc.released && svc.of !== of) return json(200, { status: "taken" });
      await this.ctx.storage.put("svc", { of, route, at: svc ? svc.at : Date.now() });
      return json(200, { status: "claimed" });
    }
    if (request.method === "POST" && url.pathname === "/svc-release") {
      if (!svc || svc.route !== route || svc.of !== String((body && body.of) || ""))
        return json(200, { status: "none" });
      await this.ctx.storage.put("svc", { ...svc, released: Date.now() });
      return json(200, { status: "released" });
    }
    if (request.method === "PUT" && url.pathname === "/claim") {
      if (svc && !svc.released) return json(200, { status: "taken" });
      if (cur && cur.route !== route) return json(200, { status: "taken" });
      await this.ctx.storage.put("h", {
        route,
        label: cleanLabel(body.label),
        at: cur ? cur.at : Date.now(),
        ...(cur && Array.isArray(cur.members) ? { members: cur.members } : {}),
      });
      return json(200, { status: "claimed" });
    }
    // The other computers of the same Personal Space (lane l-multidevice): they hold the same box key, so the phone's pin holds for each, and the gateway sends the phone to whichever is awake.
    // Only the route that holds the name says who they are, over its own signed control socket.
    if (request.method === "PUT" && url.pathname === "/members") {
      if (!cur || cur.route !== route || cur.released) return json(200, { status: "none" });
      const list = Array.isArray(body.members) ? body.members : [];
      const members = [];
      for (const m of list) {
        const r = String((m && m.route) || "");
        if (!/^[a-z2-7]{26}$/.test(r) || r === route || members.some((x) => x.route === r)) continue;
        members.push({ route: r, label: cleanLabel(m.label), ...(m && m.kind === "server" ? { kind: "server" } : {}) });
        if (members.length >= PHONE.members) break;
      }
      await this.ctx.storage.put("h", {
        ...cur,
        members,
        ...(body.selfKind === "server" ? { kind: "server" } : { kind: undefined }),
      });
      return json(200, { status: "ok", count: members.length });
    }
    if (request.method === "POST" && url.pathname === "/release") {
      if (!cur || cur.route !== route) return json(200, { status: "none" });
      await this.ctx.storage.put("h", { ...cur, released: Date.now() });
      return json(200, { status: "released" });
    }
    return json(404, { error: "not found" });
  }
}

/** Is the name free at the names directory? Fails closed: a directory that does not answer is "unavailable". @param {any} env @param {string} name */
async function nameStatus(env, name) {
  const f = typeof env.NAMES_FETCH === "function" ? env.NAMES_FETCH : globalThis.fetch.bind(globalThis);
  try {
    const r = await f(
      `${String(env.NAMES_ORIGIN || "https://names.vyre.run").replace(/\/+$/, "")}/v1/names/check?name=${encodeURIComponent(name)}`,
      { headers: { accept: "application/json" } },
    );
    const j = /** @type {any} */ (await r.json());
    const s = r.ok && j && j.data && typeof j.data.status === "string" ? j.data.status : "";
    return ["ok", "taken", "reserved", "invalid"].includes(s) ? s : "unavailable";
  } catch {
    return "unavailable";
  }
}

/**
 * Does <name>.vyre.run already have a record of its own that is not the phone wildcard? A proxied wildcard makes Cloudflare answer an A query for every name (with the zone's proxy addresses, the same
 * ones any proxied host gets), so "has an answer" says nothing. What does differ is a host that is not proxied (a server with its own address): its answer is not what a name nobody holds gets, which a
 * random label asked at the same moment shows. A proxied host that exists is fenced by INFRA instead; a host added to the zone later has to be added there.
 * Fails closed: no answer is "unavailable".
 * @param {any} env @param {string} name
 */
async function dnsTaken(env, name) {
  const f = typeof env.DOH_FETCH === "function" ? env.DOH_FETCH : globalThis.fetch.bind(globalThis);
  const zone = String(env.HOST_ZONE || PHONE.zone);
  const control = `zz-${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  /** @param {string} label */
  const answers = async (label) => {
    const r = await f(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(`${label}.${zone}`)}&type=A`, {
      headers: { accept: "application/dns-json" },
    });
    const j = /** @type {any} */ (await r.json());
    if (!r.ok || !j || typeof j.Status !== "number") throw new Error("no answer");
    return (j.Status === 0 && Array.isArray(j.Answer) ? j.Answer : [])
      .map((/** @type {any} */ a) => `${a.type}:${a.data}`)
      .sort()
      .join(",");
  };
  try {
    const [mine, none] = await Promise.all([answers(name), answers(control)]);
    return mine === none ? "ok" : "taken";
  } catch {
    return "unavailable";
  }
}

const day = () => Math.floor(Date.now() / 86_400_000);

/**
 * What a box says over its authenticated control socket about its phone address. `relay` is the RouteRelay object (its own storage keeps the one name this route holds).
 * The box hears back `{ t: "host", op, status, name?, label? }`.
 * @param {any} relay @param {any} ws @param {any} m
 */
export async function hostControl(relay, ws, m) {
  const { env } = relay;
  const route = String(relay.role(ws).route || "");
  const reply = (op, status, extra = {}) => relay.json(ws, { t: "host", op, status, ...extra });
  const op = String(m.t).slice("host.".length);
  if (!env.HOSTS) return reply(op, "unavailable");
  const mine = (await relay.ctx.storage.get("host")) || null;
  if (op === "status") {
    if (!mine) return reply(op, "none");
    const info = await (await slotOf(env, mine.name).fetch("https://host/info")).json();
    return reply(op, info.route === route && !info.released ? "claimed" : "none", {
      name: mine.name,
      label: info.label || mine.label || "",
    });
  }
  if (op === "members") {
    if (!mine) return reply(op, "none");
    const out = /** @type {any} */ (
      await (
        await slotOf(env, mine.name).fetch("https://host/members", {
          method: "PUT",
          body: JSON.stringify({
            route,
            selfKind: m.selfKind === "server" ? "server" : "computer",
            members: Array.isArray(m.members) ? m.members.slice(0, 32) : [],
          }),
        })
      ).json()
    );
    return reply(op, out.status, { name: mine.name });
  }
  if (op === "release") {
    if (!mine) return reply(op, "none");
    const out = /** @type {any} */ (
      await (
        await slotOf(env, mine.name).fetch("https://host/release", { method: "POST", body: JSON.stringify({ route }) })
      ).json()
    );
    await relay.ctx.storage.delete("host");
    return reply(op, out.status, { name: mine.name });
  }
  if (op === "service" || op === "service_release") {
    // a service site's short name: `<the Space's name>-<slug>` is registered for this Space, by the route that holds the name
    if (!mine) return reply(op, "none");
    const slug = String(m.slug || "").toLowerCase();
    if (slug.length < 2 || slug.length > 20 || !SERVICE_SLUG.test(slug))
      return reply(op, "invalid", { name: mine.name, slug });
    const label = `${mine.name}-${slug}`;
    const own = /** @type {any} */ (await (await slotOf(env, mine.name).fetch("https://host/info")).json());
    if (own.route !== route || own.released) return reply(op, "none", { name: mine.name, slug });
    const slot = slotOf(env, label);
    if (op === "service_release") {
      const out = /** @type {any} */ (
        await (
          await slot.fetch("https://host/svc-release", {
            method: "POST",
            body: JSON.stringify({ route, of: mine.name }),
          })
        ).json()
      );
      return reply(op, out.status, { name: mine.name, slug });
    }
    if (!PHONE.nameRe.test(label) || INFRA.has(label) || label.endsWith(ARTIFACT_SUFFIX) || fenceOf(env).has(label))
      return reply(op, "invalid", { name: mine.name, slug });
    const info = /** @type {any} */ (await (await slot.fetch("https://host/info")).json());
    if (info.route || (info.service && info.service.of !== mine.name))
      return reply(op, "taken", { name: mine.name, slug });
    if (!info.service) {
      const s = await nameStatus(env, label);
      if (s !== "ok") return reply(op, s === "taken" ? "taken" : s, { name: mine.name, slug });
      const d = await dnsTaken(env, label);
      if (d !== "ok") return reply(op, d, { name: mine.name, slug });
    }
    const out = /** @type {any} */ (
      await (
        await slot.fetch("https://host/svc-claim", { method: "PUT", body: JSON.stringify({ route, of: mine.name }) })
      ).json()
    );
    return reply(op, out.status, { name: mine.name, slug });
  }
  if (op !== "claim") return;
  const name = String(m.name || "").toLowerCase();
  if (!PHONE.nameRe.test(name) || INFRA.has(name) || name.endsWith(ARTIFACT_SUFFIX))
    return reply(op, "invalid", { name });
  if (fenceOf(env).has(name)) return reply(op, "reserved", { name });
  if (mine && mine.name !== name) return reply(op, "has_name", { name: mine.name });
  const label = cleanLabel(m.label);
  const key = `hostClaims:${day()}`;
  const used = Number(await relay.ctx.storage.get(key)) || 0;
  if (used >= PHONE.claimsPerDay) return reply(op, "limited", { name });
  await relay.ctx.storage.put(key, used + 1);
  const slot = slotOf(env, name);
  const info = /** @type {any} */ (await (await slot.fetch("https://host/info")).json());
  if (info.route && info.route !== route) return reply(op, "taken", { name });
  if (!info.route) {
    const s = await nameStatus(env, name);
    if (s !== "ok") return reply(op, s, { name });
    const d = await dnsTaken(env, name);
    if (d !== "ok") return reply(op, d, { name });
  }
  const out = /** @type {any} */ (
    await (await slot.fetch("https://host/claim", { method: "PUT", body: JSON.stringify({ route, label }) })).json()
  );
  if (out.status !== "claimed") return reply(op, out.status, { name });
  await relay.ctx.storage.put("host", { name, label });
  return reply(op, "claimed", { name, label });
}

const SHELL_HEADERS = (relayWss) => ({
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": `default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ${relayWss}; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
});

const PAGE_STYLE =
  "html{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:Canvas;color:CanvasText}main{max-width:26rem;padding:2rem 1.25rem;text-align:center}h1{font-size:1.25rem;margin:0 0 .5rem}p{margin:.25rem 0;opacity:.75}";

/** How long ago, in words. @param {number | null} at @param {number} now */
export function agoText(at, now) {
  if (!at) return "not seen yet";
  const min = Math.max(0, Math.round((now - at) / 60_000));
  if (min < 2) return "last seen just now";
  if (min < 60) return `last seen ${min} minutes ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `last seen ${h} ${h === 1 ? "hour" : "hours"} ago`;
  const d = Math.round(h / 24);
  return `last seen ${d} ${d === 1 ? "day" : "days"} ago`;
}

/** Every computer that serves the name is off. One computer: "<nickname> is asleep". Several: "Your computers are asleep", each with when it was last seen.
 * @param {string} label @param {string} name @param {{ label: string, seenAt: number | null }[]} [computers] */
function asleepPage(label, name, computers = []) {
  const who = esc(label || name);
  const many = computers.length > 1;
  const title = many ? "Your computers are asleep" : `${who} is asleep`;
  const list = many
    ? `<ul style="list-style:none;padding:0;margin:1rem 0 0">${computers.map((c) => `<li>${esc(c.label || "A computer")}: ${esc(agoText(c.seenAt, Date.now()))}</li>`).join("")}</ul>`
    : "";
  const line = many
    ? "Wake any of them and this page opens by itself."
    : "Wake the computer and this page opens by itself.";
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="20"><title>${title}</title><style>${PAGE_STYLE}</style><body><main><h1>${title}</h1><p>${line}</p>${list}</main></body></html>`;
}

/** @param {string} label @param {string} name */
function shellPage(label, name) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${esc(label || name)}</title><style>${PAGE_STYLE}</style><body><main id="m"><h1>${esc(label || name)}</h1><p id="s">Opening</p></main><script src="/__vyre/boot.js"></script></body></html>`;
}

/** The request as the box may see it: what the visitor asked and the few headers a page needs. @param {Request} request @param {URL} url */
export function publicHead(request, url, artifact = false, service = false) {
  /** @type {Record<string, string>} */
  const headers = {};
  if (service) {
    // a service is an app: what its browser sends it, and its own cookie jar, and the host it was asked on; never what says who the visitor is to the relay
    for (const [k, v] of request.headers) {
      const n = k.toLowerCase();
      if (SERVICE_REQUEST_KEEP.has(n) || SERVICE_REQUEST_PREFIX.some((p) => n.startsWith(p)))
        headers[n] = v.slice(0, 8192);
    }
    const cookie = request.headers.get("cookie");
    if (cookie) headers["cookie"] = cookie.slice(0, 8192);
    return {
      method: request.method,
      path: `${url.pathname}${url.search}`,
      ip: request.headers.get("cf-connecting-ip") || "",
      headers,
      s: true,
      host: url.hostname.toLowerCase(),
    };
  }
  for (const [k, v] of request.headers) if (REQUEST_KEEP.has(k.toLowerCase())) headers[k.toLowerCase()] = v;
  const head = {
    method: request.method,
    path: `${url.pathname}${url.search}`,
    ip: request.headers.get("cf-connecting-ip") || "",
    headers,
  };
  if (!artifact) return head;
  // the artifact host's own cookie goes to the box, and the host it was asked on, so the box checks the person against this origin only
  const cookie = request.headers.get("cookie");
  if (cookie) headers["cookie"] = cookie.slice(0, 2048);
  return { ...head, a: true, host: url.hostname.toLowerCase() };
}

/** The one Set-Cookie the artifact host may send: host-only (no Domain), HttpOnly, Secure, SameSite=Lax, for the artifact paths. Anything looser is dropped. @param {string | null} v */
export function artifactCookie(v) {
  if (!v || v.length > 1024) return null;
  const parts = v.split(";").map((x) => x.trim().toLowerCase());
  const has = (/** @type {string} */ a) => parts.includes(a);
  if (parts.some((x) => x.startsWith("domain="))) return null;
  if (!has("httponly") || !has("secure") || !has("samesite=lax")) return null;
  const path = parts.find((x) => x.startsWith("path="));
  if (path && path !== "path=/") return null;
  return v;
}

/**
 * One Set-Cookie of a service: host-only (no Domain), Secure, and small. The box removed Domain already; this is the second wall. @param {unknown} v
 */
export function serviceCookie(v) {
  if (typeof v !== "string" || v.length > 4096 || /[\r\n]/.test(v)) return null;
  const parts = v.split(";").map((x) => x.trim().toLowerCase());
  if (parts.some((x) => x.startsWith("domain="))) return null;
  if (!parts.includes("secure")) return null;
  return v;
}

/** The headers a service answer leaves the relay with: the app's own, the few that mean something to a browser, its cookies (checked), and noindex. No sandbox policy and no wildcard CORS: the origin is the isolation. @param {Headers} from */
export function serviceHeaders(from) {
  const h = new Headers();
  for (const [k, v] of from) if (SERVICE_RESPONSE_KEEP.has(k.toLowerCase())) h.append(k, v);
  for (const c of from.getSetCookie().slice(0, 20)) {
    const ok = serviceCookie(c);
    if (ok) h.append("set-cookie", ok);
  }
  h.set("x-robots-tag", "noindex");
  if (!h.has("x-content-type-options")) h.set("x-content-type-options", "nosniff");
  return h;
}

/** The headers a `/p/` answer leaves the relay with, whatever the box said. A redirect stays under `/p/` or leaves the host; it never lands on the app. @param {Headers} from @param {URL} url */
export function publicHeaders(from, url, artifact = false) {
  const h = new Headers();
  for (const [k, v] of from) if (RESPONSE_KEEP.has(k.toLowerCase())) h.append(k, v);
  if (artifact) {
    const c = artifactCookie(from.get("set-cookie"));
    if (c) h.append("set-cookie", c);
  }
  const location = from.get("location");
  if (location) {
    let to = null;
    try {
      to = new URL(location, url);
    } catch {
      /* not an address */
    }
    if (
      to &&
      (to.origin !== url.origin || to.pathname.startsWith("/p/") || (artifact && ARTIFACT_HOST.test(to.pathname)))
    )
      h.set("location", to.href);
  }
  // a second policy only narrows: whatever the page sent, this one still applies
  h.append("content-security-policy", PUBLIC.sandbox);
  h.set("access-control-allow-origin", "*");
  h.set("x-content-type-options", "nosniff");
  h.set("x-robots-tag", "noindex");
  h.set("referrer-policy", "no-referrer");
  return h;
}

/** A page the relay itself answers on `/p/`, under the same policy as any other. @param {number} status @param {string} title @param {string} text @param {URL} url @param {Record<string, string>} [extra] */
function publicPage(status, title, text, url, extra = {}) {
  const body = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${PAGE_STYLE}</style><body><main><h1>${esc(title)}</h1><p>${esc(text)}</p></main></body></html>`;
  return new Response(body, {
    status,
    headers: publicHeaders(
      new Headers({ "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...extra }),
      url,
    ),
  });
}

/** Names or `name/site` pairs the operator took down (the P_BLOCKED secret, comma separated): the kill switch. @param {any} env @param {string} name @param {string} site */
export function publicBlocked(env, name, site) {
  const raw = typeof env.P_BLOCKED === "string" ? env.P_BLOCKED : "";
  const list = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(name) || (site !== "" && list.includes(`${name}/${site.toLowerCase()}`));
}

/**
 * `<name>.vyre.run/p/*`: GET, HEAD and POST go to the Space over its control socket, OPTIONS is answered here. The hostname and status are logged; no path below the site, no query, no body.
 * @param {Request} request @param {any} env @param {string} name @param {{ route: string, label?: string }} info @param {() => Promise<boolean>} online
 */
async function onPublic(request, env, name, info, online, artifact = false, service = false) {
  const url = new URL(request.url);
  // a token never reaches a log
  const site = service ? "" : url.pathname.split("/")[2] || "";
  const done = (/** @type {Response} */ res) => {
    console.log(JSON.stringify({ p: url.hostname, site, status: res.status }));
    return res;
  };
  if (publicBlocked(env, name, site))
    return done(publicPage(451, "This page is not available", "It was taken down.", url));
  if (service && !SERVICE.methods.has(request.method))
    return done(new Response(null, { status: 405, headers: { allow: [...SERVICE.methods].join(", ") } }));
  if (request.method === "OPTIONS" && !service) {
    const h = publicHeaders(new Headers({ "cache-control": "no-store" }), url, artifact);
    h.set("access-control-allow-methods", "GET, HEAD, POST, OPTIONS");
    h.set("access-control-allow-headers", "content-type, x-file-name");
    h.set("access-control-max-age", "600");
    return new Response(null, { status: 204, headers: h });
  }
  if (!service && !["GET", "HEAD", "POST"].includes(request.method))
    return done(
      new Response(null, {
        status: 405,
        headers: publicHeaders(new Headers({ allow: "GET, HEAD, POST, OPTIONS" }), url, artifact),
      }),
    );
  const maxBody = service ? SERVICE.maxBody : PUBLIC.maxBody;
  const tooBig = () =>
    done(
      new Response(null, {
        status: 413,
        headers: service ? serviceHeaders(new Headers()) : publicHeaders(new Headers(), url, artifact),
      }),
    );
  if (Number(request.headers.get("content-length") || 0) > maxBody) return tooBig();
  const hasBody = service ? !["GET", "HEAD"].includes(request.method) : request.method === "POST";
  const body = hasBody ? new Uint8Array(await request.arrayBuffer()) : new Uint8Array(0);
  if (body.length > maxBody) return tooBig();
  const asleep = () =>
    publicPage(
      503,
      `${info.label || name} is offline`,
      "This page lives on a computer that is off or not connected. Try again soon.",
      url,
      { "retry-after": "20" },
    );
  if (!(await online())) return done(asleep());
  let res;
  try {
    res = await env.ROUTES.get(env.ROUTES.idFromName(info.route)).fetch("https://route/p", {
      method: "POST",
      headers: { "x-vyre-p": JSON.stringify(publicHead(request, url, artifact, service)) },
      body,
    });
  } catch {
    return done(asleep());
  }
  if (res.status === 599) return done(asleep());
  return done(
    new Response(request.method === "HEAD" ? null : res.body, {
      status: res.status,
      headers: service ? serviceHeaders(res.headers) : publicHeaders(res.headers, url, artifact),
    }),
  );
}

/** One web request trigger through the relay. @param {Request} request @param {any} env @param {string} name @param {any} info @param {() => Promise<boolean>} online */
export async function onHook(request, env, name, info, online) {
  const url = new URL(request.url);
  const notFound = () =>
    new Response(null, { status: 404, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });
  const done = (/** @type {Response} */ res) => {
    console.log(JSON.stringify({ p: url.hostname, hook: true, status: res.status }));
    return res;
  };
  const m = HOOK.exec(url.pathname);
  if (!m || url.search !== "" || request.method !== "POST" || publicBlocked(env, name, "hooks"))
    return done(notFound());
  if (Number(request.headers.get("content-length") || 0) > HOOKS.maxBody) return done(notFound());
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length > HOOKS.maxBody) return done(notFound());
  if (!(await online())) return done(notFound());
  /** @type {Record<string, string>} */
  const headers = {};
  const type = request.headers.get("content-type");
  if (type && type.length <= 200) headers["content-type"] = type;
  const key = request.headers.get("idempotency-key");
  if (key && key.length <= 200 && /^[\x21-\x7e]+$/.test(key)) headers["idempotency-key"] = key;
  const head = {
    method: "POST",
    path: url.pathname,
    ip: request.headers.get("cf-connecting-ip") || "",
    headers,
    hook: m[1],
  };
  let res;
  try {
    res = await env.ROUTES.get(env.ROUTES.idFromName(info.route)).fetch("https://route/p", {
      method: "POST",
      headers: { "x-vyre-p": JSON.stringify(head) },
      body,
    });
  } catch {
    return done(notFound());
  }
  if (res.status === 429)
    return done(new Response(null, { status: 429, headers: { "retry-after": "60", "cache-control": "no-store" } }));
  if (res.status !== 200) return done(notFound());
  return done(
    new Response('{"accepted":true}', {
      status: 200,
      headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
    }),
  );
}

/** What the box may see of a request on the door. @param {Request} request @param {URL} url */
export function doorHead(request, url) {
  /** @type {Record<string, string>} */
  const headers = {};
  for (const [k, v] of request.headers) if (DOOR_KEEP.has(k.toLowerCase())) headers[k.toLowerCase()] = v;
  const auth = request.headers.get("authorization");
  if (auth && url.pathname === "/mcp") headers["authorization"] = auth;
  return {
    method: request.method,
    path: `${url.pathname}${url.search}`,
    ip: request.headers.get("cf-connecting-ip") || "",
    headers,
    door: true,
  };
}

/** The headers a door answer leaves with: the box's own policy on a page stays, and nothing that sets state in a browser leaves. @param {Headers} from */
export function doorHeaders(from) {
  const h = new Headers();
  for (const [k, v] of from) if (DOOR_BACK.has(k.toLowerCase())) h.append(k, v);
  h.set("x-content-type-options", "nosniff");
  h.set("cache-control", "no-store");
  return h;
}

/**
 * `<name>.vyre.run/mcp` and the OAuth addresses: GET, HEAD, POST, DELETE and OPTIONS go to the Space over its control socket. The hostname and status are logged; no path, no query, no body.
 * @param {Request} request @param {any} env @param {string} name @param {{ route: string, label?: string }} info @param {() => Promise<boolean>} online
 */
async function onDoor(request, env, name, info, online) {
  const url = new URL(request.url);
  const done = (/** @type {Response} */ res) => {
    console.log(JSON.stringify({ door: url.hostname, status: res.status }));
    return res;
  };
  if (publicBlocked(env, name, "")) return done(new Response(null, { status: 451 }));
  if (!["GET", "HEAD", "POST", "DELETE", "OPTIONS"].includes(request.method))
    return done(new Response(null, { status: 405, headers: { allow: "GET, HEAD, POST, DELETE, OPTIONS" } }));
  if (Number(request.headers.get("content-length") || 0) > PUBLIC.maxBody)
    return done(new Response(null, { status: 413 }));
  const body = request.method === "POST" ? new Uint8Array(await request.arrayBuffer()) : new Uint8Array(0);
  if (body.length > PUBLIC.maxBody) return done(new Response(null, { status: 413 }));
  const asleep = () =>
    url.pathname === "/oauth/authorize"
      ? new Response(asleepPage(info.label, name), {
          status: 503,
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "retry-after": "20" },
        })
      : json(
          503,
          {
            error: "temporarily_unavailable",
            error_description: "The computer this Space runs on is off or not connected.",
          },
          { "retry-after": "20" },
        );
  if (!(await online())) return done(asleep());
  let res;
  try {
    res = await env.ROUTES.get(env.ROUTES.idFromName(info.route)).fetch("https://route/p", {
      method: "POST",
      headers: { "x-vyre-p": JSON.stringify(doorHead(request, url)) },
      body,
    });
  } catch {
    return done(asleep());
  }
  if (res.status === 599) return done(asleep());
  return done(
    new Response(request.method === "HEAD" ? null : res.body, {
      status: res.status,
      headers: doorHeaders(res.headers),
    }),
  );
}

/** Names seen unclaimed a moment ago, per isolate, so the hosts under the wildcard that are not phone names cost one lookup a minute, not one per request. */
const NEGATIVE_MS = 10_000;
const negative = new Map();
/** @param {string} host @param {boolean} [set] */
function unclaimed(host, set = false) {
  const now = Date.now();
  if (set) {
    if (negative.size > 512) negative.clear();
    negative.set(host, now + NEGATIVE_MS);
    return true;
  }
  const until = negative.get(host);
  return until !== undefined && until > now;
}
/** Forget a cached "unclaimed" (a claim just made; tests). @param {string} [host] */
export function forgetUnclaimed(host) {
  host === undefined ? negative.clear() : negative.delete(host);
}

/** The request to the origin of its own host. A staging Worker has no origin behind its host, and an origin that answers with a Cloudflare error is a name nobody holds. @param {Request} request @param {any} env */
export async function passthrough(request, env) {
  if (env.STAGE_HOST) return new Response(null, { status: 404 });
  try {
    const res = await (typeof env.ORIGIN_FETCH === "function" ? env.ORIGIN_FETCH : globalThis.fetch.bind(globalThis))(
      request,
    );
    return res.status >= 520 ? new Response(null, { status: 404 }) : res;
  } catch {
    return new Response(null, { status: 404 });
  }
}

/**
 * The gateway for `<name>.vyre.run`.
 *  - a name nobody claimed here: the request goes on to the host's own origin, untouched (see passthrough);
 *  - `/__vyre/info.json`: { name, label, route, relay, online } for the shell;
 *  - `/__vyre/*`: the shell's static files (env.ASSETS), the service worker allowed to scope the whole origin;
 *  - any other GET: the shell page, or "<nickname> is asleep" (503) when the box is offline. After the first visit the service worker answers navigations itself.
 * @param {Request} request @param {any} env @param {string} name
 */
export async function onHost(request, env, name, artifact = false) {
  let service = false;
  const url = new URL(request.url);
  // Not ours unless a route holds this name: anything else under the wildcard (a download bucket, a site, a tunnel) goes to its own origin untouched, and an error anywhere here does the same.
  let info = /** @type {any} */ ({});
  try {
    if (env.HOSTS && !unclaimed(url.hostname)) {
      info = await (await slotOf(env, name).fetch("https://host/info")).json();
      // an exact claimed name wins; otherwise the label may be a service site's short name a Space registered, and the Space is the one that answers for it
      if (!info.route && !artifact && info.service && typeof info.service.of === "string") {
        const owner = await (await slotOf(env, info.service.of).fetch("https://host/info")).json();
        if (owner.route && !owner.released) {
          info = owner;
          name = String(
            /** @type {any} */ (await (await slotOf(env, name).fetch("https://host/info")).json()).service.of,
          );
          service = true;
        }
      }
      if (!service && (!info.route || info.released)) unclaimed(url.hostname, true);
    }
  } catch {
    return passthrough(request, env);
  }
  if (!service && (!info.route || info.released)) {
    // "is this name a Space on the relay?" has an answer for a name nobody holds too, readable from any page: the app's address box tells a wrong name ("No Space at ...") from a Space
    // that is not answering. It says only that the name is free here, which the names directory says to anyone already.
    if (
      !artifact &&
      !service &&
      url.pathname === "/__vyre/info.json" &&
      (request.method === "GET" || request.method === "HEAD")
    )
      return json(404, { name, held: false }, INFO_CORS);
    return passthrough(request, env);
  }
  const relayWss = String(env.RELAY_PUBLIC_URL || "wss://relay.vyre.run");
  /** @param {string} route @returns {Promise<{ online: boolean, seenAt: number | null, boxKey?: { box: string, pub: string, sig: string } }>} */
  const stateOf = async (route) => {
    try {
      const j = /** @type {any} */ (
        await (await env.ROUTES.get(env.ROUTES.idFromName(route)).fetch("https://route/online")).json()
      );
      const k = j.boxKey;
      const boxKey =
        k && typeof k.box === "string" && typeof k.pub === "string" && typeof k.sig === "string"
          ? { box: k.box, pub: k.pub, sig: k.sig }
          : undefined;
      return {
        online: Boolean(j.online),
        seenAt: typeof j.seenAt === "number" ? j.seenAt : null,
        ...(boxKey ? { boxKey } : {}),
      };
    } catch {
      return { online: false, seenAt: null };
    }
  };
  // One Personal Space on several computers: the person's computers first (the name's own route first among them), then their servers (the owner's order of 3 Nov: a computer of theirs that is
  // awake, then their own server). The phone goes to the first that is awake, and so do public pages and the door; a phone's chat runs on the computer it reached.
  const members = Array.isArray(info.members) ? info.members : [];
  const all0 = [
    { route: info.route, label: info.label || "", server: info.kind === "server" },
    ...members.map((/** @type {any} */ m) => ({
      route: String(m.route),
      label: String(m.label || ""),
      server: m.kind === "server",
    })),
  ];
  const routes = [...all0.filter((r) => !r.server), ...all0.filter((r) => r.server)];
  let states =
    /** @type {{ online: boolean, seenAt: number | null, boxKey?: { box: string, pub: string, sig: string } }[] | null} */ (
      null
    );
  const all = async () => (states ??= await Promise.all(routes.map((r) => stateOf(r.route))));
  if (members.length) {
    const s = await all();
    const awake = routes.findIndex((_, i) => s[i]?.online);
    if (awake >= 0) info = { ...info, route: routes[awake].route };
  }
  const online = async () => (await all()).some((x) => x.online);
  // a service host answers every path of its service, from the box, which asks for the session: never the app, the door or /p/
  if (service) return onPublic(request, env, name, info, online, false, true);
  // the artifact host answers its own two kinds of path and nothing else: never the app, the door or /p/
  if (artifact)
    return ARTIFACT_HOST.test(url.pathname)
      ? onPublic(request, env, name, info, online, true)
      : new Response(null, { status: 404, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });
  if (url.pathname.startsWith("/hooks/")) return onHook(request, env, name, info, online);
  if (url.pathname === "/p" || url.pathname.startsWith("/p/")) return onPublic(request, env, name, info, online);
  if (DOOR.test(url.pathname)) return onDoor(request, env, name, info, online);
  // an artifact's plain address: the app opens it for whoever is signed in
  const plain = /^\/a\/([a-z0-9_]{1,80})\/?$/.exec(url.pathname);
  if (plain && request.method === "GET")
    return new Response(null, {
      status: 302,
      headers: { location: `/#subject=artifact:${plain[1]}`, "cache-control": "no-store" },
    });
  // The Space was on its own domain before and moved back to the relay: a browser that opened it there still has the app's worker (/sw.js, scope /), which would keep answering this name from its
  // cache. The browser's own update check asks for /sw.js from the network; this answers with a worker that removes itself and sends the open pages here again (the mirror of host/src/routes/relay-worker.ts).
  if (url.pathname === "/sw.js" && (request.method === "GET" || request.method === "HEAD"))
    return new Response(request.method === "HEAD" ? null : RETIRING_APP_WORKER, {
      status: 200,
      headers: {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "no-store",
        "service-worker-allowed": "/",
        "x-content-type-options": "nosniff",
      },
    });
  if (url.pathname === "/__vyre/info.json") {
    const s = await all();
    // readable from any page (INFO_CORS): the desktop app and a page of another Space ask it to learn that this name is a relay Space, and whether its computer is awake
    return json(
      200,
      {
        name,
        label: info.label || "",
        route: info.route,
        relay: relayWss,
        online: await online(),
        hooks: true,
        // the box key this name's own computer says devices should pin, signed with its route key (relay/client/attest.js checks it): a device with no link pins it and signs in over the channel
        ...(s.find((x, i) => routes[i]?.route === info.route && x.boxKey)?.boxKey
          ? { boxKey: s.find((x, i) => routes[i]?.route === info.route && x.boxKey)?.boxKey }
          : {}),
        // when a computer of the Space was last seen, for "is asleep" said somewhere other than this name's own page
        seenAt: s.reduce(
          (/** @type {number | null} */ m, x) => (x.seenAt && (!m || x.seenAt > m) ? x.seenAt : m),
          null,
        ),
        ...(members.length
          ? {
              computers: routes.map((r, i) => ({
                label: r.label,
                online: Boolean(s[i]?.online),
                seenAt: s[i]?.seenAt ?? null,
              })),
            }
          : {}),
      },
      INFO_CORS,
    );
  }
  if (url.pathname.startsWith("/__vyre/")) {
    if (!env.ASSETS || (request.method !== "GET" && request.method !== "HEAD"))
      return new Response(null, { status: 404, headers: { "x-vyre-gateway": "no-assets" } });
    const res = await env.ASSETS.fetch(
      new Request(new URL(url.pathname, "https://assets.invalid"), { method: request.method }),
    );
    if (res.status !== 200)
      return new Response(null, { status: 404, headers: { "x-vyre-gateway": `asset-${res.status}` } });
    const headers = new Headers(res.headers);
    headers.set("cache-control", "no-cache");
    headers.set("x-content-type-options", "nosniff");
    if (url.pathname === "/__vyre/sw.js") {
      headers.set("service-worker-allowed", "/");
      headers.set("content-type", "text/javascript; charset=utf-8");
    }
    return new Response(res.body, { status: 200, headers });
  }
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  const headers = SHELL_HEADERS(relayWss);
  if (!(await online())) {
    const s = await all();
    return new Response(
      request.method === "HEAD"
        ? null
        : asleepPage(
            info.label,
            name,
            routes.map((r, i) => ({ label: r.label, seenAt: s[i]?.seenAt ?? null })),
          ),
      { status: 503, headers: { ...headers, "retry-after": "20" } },
    );
  }
  return new Response(request.method === "HEAD" ? null : shellPage(info.label, name), { status: 200, headers });
}

/** The worker the app registered on an address of its own (/sw.js), replaced by one that retires itself when the name comes back to the relay. */
export const RETIRING_APP_WORKER = `// Vyre: this address is the relay's again. This worker removes itself.
self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    await self.clients.claim();
    await self.registration.unregister();
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of open) { try { await c.navigate(c.url); } catch (e) { /* reloads itself at its next start */ } }
  })());
});
self.addEventListener("fetch", () => {});
`;
