// /p/huddle/<token>/...: what a guest with no account reaches to be in a huddle. The token in the path is the only credential, as for signing (sign-route.ts).
//   GET  /p/huddle/<token>/            the page shell: the same bytes for every token, so a mail scanner opening the link joins nobody
//   GET  /p/huddle/<token>/assets/<n>  the page's files (guest.js, mesh.js, player.js), the same for every token
//   GET  /p/huddle/<token>/stream      the guest's one event stream: the room's frames for them (offers, the roster, an agent's voice)
//   POST /p/huddle/<token>/view|join|signal|mute|leave|ice
// The module decides what a token may do (huddles.guest_view and huddles.guest_act); this file shapes HTTP, limits tries per token and per address, and never lets an internal word or id leave. Every bad token
// (shape, unknown, expired, replaced, the huddle over) gets one byte-identical 404.
import type http from "node:http";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { sourceOfReq } from "../daemon/preauth.ts";
import { Window } from "./sign-route.ts";
import { realClock } from "../../../kernel/src/clock/index.ts";
import type { Clock } from "../../../kernel/src/clock/index.ts";
import type { GuestStreams } from "../seams/huddles.ts";

export const GUEST_REFUSAL = "This link is not valid. Ask the person who sent it for a new one.";
const REFUSAL_BODY = JSON.stringify({ error: { code: "link.invalid", message: GUEST_REFUSAL } });
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const BODY_MAX = 64 * 1024;
const LIMITS = { token: 600, address: 300, tries: 20 };
const HEARTBEAT_MS = 15_000;
/**
 * The page's policy: its own scripts and no other (no inline script, no eval), its own stylesheet, requests to this link's own endpoints and nothing else (a path source: /p/huddle/<token>/), no frames, no
 * forms, no plugins. A page that is not asked for by a normal Host header gets the plainest form of the same.
 */
function shellCsp(req: http.IncomingMessage, token: string): string {
  const host = String(req.headers.host ?? "");
  const proto = String(req.headers["x-forwarded-proto"] ?? ((req.socket as { encrypted?: boolean }).encrypted ? "https" : "http")).split(",")[0]!.trim();
  const connect = /^[A-Za-z0-9.\-:[\]]{1,255}$/.test(host) && (proto === "http" || proto === "https") ? `${proto}://${host}/p/huddle/${token}/` : "'self'";
  return `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src ${connect}; media-src 'self' blob: mediastream:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
}
const PLAIN_CSP = "default-src 'none'; style-src 'self'; frame-ancestors 'none'; form-action 'none'";
const DATA_CSP = "default-src 'none'; frame-ancestors 'none'";

const ASSETS = new URL("./huddle-assets/", import.meta.url);
const LIB = new URL("../../../lib/", import.meta.url);
let built: Map<string, string> | null = null;
/** The page's files. The mesh and the voice player are the app's own files (lib/), their types stripped: the guest runs the same code the app does. */
function assets(): Map<string, string> {
  if (built) return built;
  const m = new Map<string, string>();
  m.set("guest.js", readFileSync(new URL("guest.js", ASSETS), "utf8"));
  m.set("guest.css", readFileSync(new URL("guest.css", ASSETS), "utf8"));
  // the kernel's one clock, for the page too: it is the same file, its types stripped
  m.set("clock.js", stripTypeScriptTypes(readFileSync(new URL("../../../kernel/src/clock/index.ts", import.meta.url), "utf8")));
  m.set("mesh.js", stripTypeScriptTypes(readFileSync(new URL("huddle-mesh.ts", LIB), "utf8")));
  m.set("player.js", stripTypeScriptTypes(readFileSync(new URL("huddle-player.ts", LIB), "utf8")));
  built = m;
  return m;
}

export const guestShell = (): string => `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Join the huddle</title>
<link rel="stylesheet" href="assets/guest.css">
<main>
<h1>Join the huddle</h1>
<p id="bad" class="bad" hidden></p>
<section id="pre" hidden>
<p id="who">You have been invited to talk. Your microphone is used only while you are in.</p>
<p>An AI team is in this call and the call is transcribed.</p>
<label for="name">Your name</label>
<input id="name" autocomplete="name" maxlength="60" placeholder="Your name">
<button id="join">Join with microphone</button>
</section>
<section id="in" hidden>
<ul id="people"></ul>
<button id="mute" class="plain">Mute</button>
<button id="leave" class="plain">Leave</button>
</section>
<p id="gone" hidden>You left the huddle. You can close this page.</p>
<p id="status"></p>
<div id="audio" hidden></div>
</main>
<script type="module" src="assets/guest.js"></script>
</html>
`;

const common = (extra: Record<string, string | number> = {}): Record<string, string | number> => ({
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  // no other page keeps a handle on this one
  "cross-origin-opener-policy": "same-origin",
  ...extra,
});
function json(res: http.ServerResponse, status: number, body: unknown, extra: Record<string, string | number> = {}): void {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, common({ "content-type": "application/json; charset=utf-8", "content-security-policy": DATA_CSP, "content-length": Buffer.byteLength(text), ...extra }));
  res.end(text);
}
function notValidPage(res: http.ServerResponse): void {
  const body = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>This link is not valid</title><p>${GUEST_REFUSAL}</p>`;
  res.writeHead(404, common({ "content-type": "text/html; charset=utf-8", "content-security-policy": PLAIN_CSP, "content-length": Buffer.byteLength(body) }));
  res.end(body);
}
async function readJson(req: http.IncomingMessage): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; status: number; text: string }> {
  const type = String(req.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
  if (type !== "application/json") {
    req.resume();
    return { ok: false, status: 415, text: "This address takes a JSON request." };
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > BODY_MAX) return { ok: false, status: 413, text: "That is too large." };
    chunks.push(c as Buffer);
  }
  if (size === 0) return { ok: true, body: {} };
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("not an object");
    return { ok: true, body: v as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, text: "That request could not be read." };
  }
}
const codeOf = (e: unknown): string | undefined => (e as { error?: { code?: string } } | null)?.error?.code;
const messageOf = (e: unknown): string | undefined => (e as { error?: { message?: string } } | null)?.error?.message;

export interface GuestRouteDeps {
  /** Runs one of the two guest capabilities as the host. Rejects with the capability's error. */
  call(cap: "huddles.guest_view" | "huddles.guest_act", input: Record<string, unknown>): Promise<unknown>;
  streams: GuestStreams;
  /** The kernel clock (time and timers). Default: the real one. */
  clock?: Clock;
  heartbeatMs?: number;
  /** How often an open stream asks again whether its link still works. Default 30 s. */
  recheckMs?: number;
}

export function createGuestRoute(deps: GuestRouteDeps): {
  handle(req: http.IncomingMessage, res: http.ServerResponse, token: string, tail: string): void;
} {
  const clock = deps.clock ?? realClock;
  const now = (): number => clock.now();
  const perToken = new Window(now);
  const perAddress = new Window(now);
  const refusals = new Window(now);

  function fromError(res: http.ServerResponse, e: unknown, ip: string): void {
    const code = codeOf(e);
    if (code === "auth.bad_credentials") {
      refusals.allow(ip, LIMITS.tries);
      return json(res, 404, REFUSAL_BODY);
    }
    if (code === "validation.precondition_failed" || code === "validation.bad_input")
      return json(res, 409, { error: { code: "validation.precondition_failed", message: messageOf(e) ?? "That did not work. Check it and try again." } });
    if (code === "rate_limit.exceeded")
      return json(res, 429, { error: { code: "rate_limit.exceeded", message: "Too many tries. Wait a minute and try again." } }, { "retry-after": 60 });
    return json(res, 503, { error: { code: "unavailable", message: "This did not work just now. Try again in a minute." } }, { "retry-after": 30 });
  }

  return {
    handle(req, res, token, tail) {
      const method = (req.method ?? "GET").toUpperCase();
      if (method !== "GET" && method !== "HEAD" && method !== "POST") {
        res.writeHead(405, common({ allow: "GET, HEAD, POST", "content-length": 0 }));
        res.end();
        return;
      }
      const ip = sourceOfReq(req).slice(0, 64);
      const rest = tail === "" ? "/" : tail;
      const tooMany = (): void => json(res, 429, { error: { code: "rate_limit.exceeded", message: "Too many tries. Wait a minute and try again." } }, { "retry-after": 60 });
      if (!TOKEN.test(token)) {
        refusals.allow(ip, LIMITS.tries);
        if (!perAddress.allow(ip, LIMITS.address) || refusals.over(ip, LIMITS.tries * 3)) return tooMany();
        if (method === "GET" && rest === "/") return notValidPage(res);
        return json(res, 404, REFUSAL_BODY);
      }
      if (!perAddress.allow(ip, LIMITS.address) || !perToken.allow(token, LIMITS.token) || refusals.over(ip, LIMITS.tries)) return tooMany();

      if (method === "GET" || method === "HEAD") {
        if (rest === "/") {
          const body = guestShell();
          res.writeHead(200, common({ "content-type": "text/html; charset=utf-8", "content-security-policy": shellCsp(req, token), "content-length": Buffer.byteLength(body) }));
          res.end(method === "HEAD" ? undefined : body);
          return;
        }
        const asset = /^\/assets\/([A-Za-z0-9._-]{1,64})$/.exec(rest);
        if (asset) {
          let text: string | undefined;
          try {
            text = assets().get(asset[1] as string);
          } catch {
            return json(res, 503, { error: { code: "unavailable", message: "This did not work just now. Try again in a minute." } });
          }
          if (text === undefined) return json(res, 404, REFUSAL_BODY);
          res.writeHead(200, common({ "content-type": asset[1]!.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8", "content-security-policy": DATA_CSP, "content-length": Buffer.byteLength(text), "cache-control": "public, max-age=300" }));
          res.end(method === "HEAD" ? undefined : text);
          return;
        }
        if (rest === "/stream" && method === "GET") {
          void deps.call("huddles.guest_view", { token }).then(
            (out) => {
              const key = String((out as { me?: { who?: string } }).me?.who ?? "");
              if (!key.startsWith("guest:")) return json(res, 404, REFUSAL_BODY);
              res.writeHead(200, common({ "content-type": "text/event-stream; charset=utf-8", "content-security-policy": DATA_CSP, connection: "keep-alive", "x-accel-buffering": "no" }));
              res.write("retry: 2000\n\n");
              const beat = clock.setEvery(deps.heartbeatMs ?? HEARTBEAT_MS, () => void res.write(": hb\n\n"));
              // a link that was replaced, ran out, or whose huddle ended stops being a way to listen: the stream asks again and ends when the answer is no
              const recheck = clock.setEvery(deps.recheckMs ?? 30_000, () => {
                void deps.call("huddles.guest_view", { token }).catch(() => {
                  deps.streams.drop(key);
                  res.end();
                });
              });
              const detach = deps.streams.attach(
                key,
                (frame) => void res.write(`data: ${JSON.stringify(frame)}\n\n`),
                () => res.end(),
              );
              req.on("close", () => {
                beat.cancel();
                recheck.cancel();
                detach();
              });
            },
            (e: unknown) => fromError(res, e, ip),
          );
          return;
        }
        return json(res, 404, REFUSAL_BODY);
      }

      const op = /^\/(view|join|signal|mute|leave|ice)$/.exec(rest)?.[1];
      if (!op) return json(res, 404, REFUSAL_BODY);
      void readJson(req).then(async (got) => {
        if (!got.ok) return json(res, got.status, { error: { code: "validation.bad_input", message: got.text } });
        try {
          if (op === "view") return json(res, 200, { data: await deps.call("huddles.guest_view", { token }) });
          const b = got.body;
          const out = (await deps.call("huddles.guest_act", {
            token,
            op,
            ...(typeof b["name"] === "string" ? { name: b["name"] } : {}),
            ...(typeof b["to"] === "string" ? { to: b["to"] } : {}),
            ...(typeof b["kind"] === "string" ? { kind: b["kind"] } : {}),
            ...(typeof b["data"] === "object" && b["data"] !== null ? { data: b["data"] } : {}),
            ...(typeof b["on"] === "boolean" ? { on: b["on"] } : {}),
          })) as { result?: unknown };
          return json(res, 200, { data: out.result ?? out });
        } catch (e) {
          fromError(res, e, ip);
        }
      });
    },
  };
}
