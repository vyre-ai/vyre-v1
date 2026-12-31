// The TV's own address (DESIGN-AGENTS-2.0 part 21). A TV has no sign-in: POST /tv/start gives it a code to show and a key to keep, and GET /tv/slides with that key answers what it may show. The host runs
// the two host-only capabilities for it; the slides themselves are read as the TV's own service, which may see only the lists an admin's press shared with it. A TV can ask for nothing else.
import { createHash } from "node:crypto";
import type http from "node:http";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { sourceOfReq } from "../daemon/preauth.ts";
import { realClock } from "../../../kernel/src/clock/index.ts";

export interface TvRouteDeps {
  /** a host-only capability (tv.code, tv.screen) */
  host(cap: "tv.code" | "tv.screen", input: Record<string, unknown>): Promise<unknown>;
  /** tv.show as the TV's own service */
  slides(as: string): Promise<{ slides: unknown[]; today: string; place?: string }>;
  now?(): number;
}

const ROOT = new URL("../../../", import.meta.url);
/** The page's own two files are in tv-page/ (no app around them); the rest are the app's own TV files, types stripped, so the wall and the app draw a slide the same way. This list is everything a stranger can read here. */
export const FILES = [
  "ui/src/v2/tokens.css",
  "ui/src/v2/tv/tv.css",
  "host/src/routes/tv-page/wall.css",
  "host/src/routes/tv-page/wall.ts",
  "ui/src/v2/tv/stage.ts",
  "ui/src/v2/tv/slides.ts",
  "ui/src/v2/tv/win.ts",
  "ui/src/v2/esc.ts",
  "ui/src/v2/dashboard/model.ts",
  "ui/src/v2/faces/shapes.ts",
  "ui/src/v2/faces/draw.ts",
  "ui/src/v2/faces/faces.css",
  "lib/faces.ts",
  "lib/zones.ts",
  "kernel/src/clock/index.ts",
];
const SHELL = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>TV</title>
<link rel="stylesheet" href="/tv/src/ui/src/v2/tokens.css"><link rel="stylesheet" href="/tv/src/ui/src/v2/tv/tv.css"><link rel="stylesheet" href="/tv/src/host/src/routes/tv-page/wall.css">
<div class="v2 v2-tv lift" data-theme="light"><div class="tvs stg max" role="status" aria-label="TV"><header><b></b><span></span><time></time></header></div></div>
<script type="module" src="/tv/src/host/src/routes/tv-page/wall.ts"></script>
`;
const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

let built: Map<string, { type: string; body: string }> | null = null;
function files(): Map<string, { type: string; body: string }> {
  if (built) return built;
  built = new Map([["/tv", { type: "text/html", body: SHELL }]]);
  for (const path of FILES) {
    const text = readFileSync(new URL(path, ROOT), "utf8");
    const css = path.endsWith(".css");
    built.set(`/tv/src/${path}`, { type: css ? "text/css" : "text/javascript", body: css ? text : stripTypeScriptTypes(text) });
  }
  return built;
}

const hash = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 32);

/** The first `keep` groups of an address. A modern (IPv6) connection holds a whole /64 (four groups), and one customer is often given the /48 around it (three). An old address is itself. */
function network(address: string, keep: 3 | 4): string {
  if (!address.includes(":") || address.includes(".")) return address;
  const [head = "", tail] = address.split("%")[0]!.split("::");
  const first = head ? head.split(":") : [];
  const last = tail ? tail.split(":") : [];
  const groups = tail === undefined ? first : [...first, ...Array<string>(Math.max(0, 8 - first.length - last.length)).fill("0"), ...last];
  return `${groups.slice(0, keep).map((g) => parseInt(g, 16).toString(16)).join(":")}::/${keep * 16}`;
}

/** A TV's key as it was handed out. */
const KEY = /^[0-9a-f]{64}$/;

/** A TV asks for slides every few seconds and for a code once. One address gets ten codes in the five minutes a code lives. A TV whose key is real is counted by itself, never with its neighbours: that is how it hears it was stopped. */
const LIMIT = { start: { most: 10, ms: 300_000 }, slides: { most: 60, ms: 60_000 } };

export function createTvRoute(deps: TvRouteDeps) {
  const now = deps.now ?? (() => realClock.now());
  const seen = new Map<string, { from: number; count: number }>();
  /** keys (hashed) this server handed out or found good */
  const real = new Set<string>();
  const remember = (key: string): void => {
    if (real.size > 5_000) real.clear();
    real.add(key);
  };
  function over(key: string, limit: { most: number; ms: number }): boolean {
    const t = now();
    const w = seen.get(key);
    if (!w || t - w.from >= limit.ms) {
      if (seen.size > 5_000) seen.clear();
      seen.set(key, { from: t, count: 1 });
      return false;
    }
    return ++w.count > limit.most;
  }
  const answer = (res: http.ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    res.end(JSON.stringify(body));
  };

  /** A key this server has not seen (it forgets them all when it restarts) is looked up before it is counted with its neighbours. */
  async function know(secret: string): Promise<void> {
    if (!KEY.test(secret) || real.has(hash(secret))) return;
    const screen = (await deps.host("tv.screen", { secret })) as { state: string };
    if (screen.state !== "off") remember(hash(secret));
  }
  async function start(res: http.ServerResponse, address: string): Promise<void> {
    // the range and the house in it: when the waiting list is full, the range that holds the most gives way
    const got = (await deps.host("tv.code", { from: hash(network(address, 3)) + hash(network(address, 4)) })) as { secret: string };
    remember(hash(got.secret));
    answer(res, 200, got);
  }
  async function slides(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const secret = req.headers["x-tv-key"];
    if (typeof secret !== "string" || !KEY.test(secret)) return answer(res, 200, { state: "off" });
    const screen = (await deps.host("tv.screen", { secret })) as { state: string; as?: string };
    if (screen.state === "off") real.delete(hash(secret));
    else remember(hash(secret));
    if (screen.state !== "on" || !screen.as) return answer(res, 200, { state: screen.state });
    const { slides: shown, today, place } = await deps.slides(screen.as);
    answer(res, 200, { state: "on", slides: shown, today, place });
  }

  return {
    handle(req: http.IncomingMessage, res: http.ServerResponse): boolean {
      const path = (req.url ?? "").split("?")[0]!;
      const file = req.method === "GET" ? files().get(path === "/tv/" ? "/tv" : path) : undefined;
      if (file) {
        res.writeHead(200, {
          "content-type": `${file.type}; charset=utf-8`,
          "cache-control": "no-cache",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
          "content-security-policy": PAGE_CSP,
        });
        res.end(file.body);
        return true;
      }
      const which = req.method === "POST" && path === "/tv/start" ? "start" : req.method === "GET" && path === "/tv/slides" ? "slides" : null;
      if (!which) return false;
      const address = sourceOfReq(req).slice(0, 64);
      const secret = which === "slides" ? String(req.headers["x-tv-key"] ?? "") : "";
      const serve = async (): Promise<void> => {
        if (which === "slides") await know(secret);
        const key = hash(secret);
        if (over(`${which}:${real.has(key) ? key : network(address, 4)}`, LIMIT[which])) {
          res.setHeader("retry-after", String(LIMIT[which].ms / 1000));
          return answer(res, 429, { error: "too many tries" });
        }
        await (which === "start" ? start(res, address) : slides(req, res));
      };
      serve().catch(() => answer(res, 503, { error: "not now" }));
      return true;
    },
  };
}
