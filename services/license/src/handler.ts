// The service's HTTP face: two public routes for Spaces, a small admin set behind a bearer token, and a health check.
// Bodies are read to a small limit and parsed as data. The log gets the method, path and status, never a body, a code or a key.
import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import { MAX_FILE_DAYS } from "./service.ts";
import type { Service } from "./service.ts";
import { addressKey, createLimiter } from "./ratelimit.ts";

const MAX_BODY = 4096;

/** Which header holds the caller's address, or false to use the connection's own address. */
export type TrustProxy = false | "x-forwarded-for" | "x-real-ip";

/** Reads LICENSE_TRUST_PROXY. A value that is not known stops the start, so a typing mistake never turns the limits off quietly. */
export function trustProxyOf(value: string | undefined): TrustProxy {
  if (value === undefined || value === "" || value === "0") return false;
  if (value === "1") return "x-forwarded-for";
  if (value === "x-real-ip") return "x-real-ip";
  throw new Error("LICENSE_TRUST_PROXY must be 0, 1 or x-real-ip.");
}

export interface HandlerDeps {
  service: Service;
  adminToken: string;
  /** Behind a proxy: "x-forwarded-for" takes that header's last entry, "x-real-ip" takes that header (Railway's edge sets it). */
  trustProxy: TrustProxy;
  log(line: string): void;
  now(): number;
}

const digest = (s: string): Buffer => createHash("sha256").update(s).digest();

function addressOf(req: IncomingMessage, trustProxy: TrustProxy): string {
  if (trustProxy === "x-real-ip") {
    const real = req.headers["x-real-ip"];
    if (typeof real === "string" && isIP(real) !== 0) return real;
  } else if (trustProxy === "x-forwarded-for") {
    const h = req.headers["x-forwarded-for"];
    const last = (Array.isArray(h) ? h.join(",") : (h ?? "")).split(",").pop()?.trim();
    if (last) return last;
  }
  return req.socket.remoteAddress ?? "unknown";
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > MAX_BODY) return undefined;
    chunks.push(c as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    return undefined;
  }
}

export function createHandler(d: HandlerDeps): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const adminTries = createLimiter({ now: d.now, max: 10, windowMs: 60_000 });
  const expected = digest(d.adminToken);
  const send = (res: ServerResponse, status: number, body: unknown): number => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
    return status;
  };

  return async (req, res) => {
    const url = (req.url ?? "").split("?")[0] ?? "";
    const method = req.method ?? "";
    let status = 500;
    try {
      const address = addressOf(req, d.trustProxy);
      if (method === "GET" && url === "/healthz") status = send(res, 200, { ok: true });
      else if (method === "POST" && (url === "/v1/activate" || url === "/v1/renew")) {
        const a = d.service.ask(url === "/v1/activate" ? "activate" : "renew", await readJson(req), address);
        status = send(res, a.status, a.body);
      } else if (url.startsWith("/admin/")) {
        const given = /^Bearer (.+)$/.exec(String(req.headers["authorization"] ?? ""))?.[1] ?? "";
        if (!adminTries.allow(`admin:${addressKey(address)}`)) status = send(res, 429, { error: "rate_limited" });
        else if (!timingSafeEqual(digest(given), expected)) status = send(res, 401, { error: "unauthorized" });
        else if (method === "GET" && url === "/admin/whoami") status = send(res, 200, { address, limitedAs: addressKey(address) });
        else status = await admin(d.service, method, url, req, res, send);
      } else status = send(res, 404, { error: "not_found" });
    } catch (e) {
      // The name of the failure is enough to find it; the message may hold input.
      d.log(`internal error ${e instanceof Error ? e.name : "unknown"}`);
      if (!res.headersSent) status = send(res, 500, { error: "internal" });
    }
    d.log(`${method} ${url} ${status}`);
  };
}

async function admin(
  svc: Service,
  method: string,
  url: string,
  req: IncomingMessage,
  res: ServerResponse,
  send: (res: ServerResponse, status: number, body: unknown) => number,
): Promise<number> {
  if (method === "GET" && url === "/admin/licenses") return send(res, 200, { licenses: svc.list() });
  if (method === "GET" && url === "/admin/backup") {
    const copy = svc.backup();
    res.writeHead(200, { "content-type": "application/vnd.sqlite3", "content-length": copy.length, "cache-control": "no-store" });
    res.end(copy);
    return 200;
  }
  if (method !== "POST") return send(res, 404, { error: "not_found" });
  const b = (await readJson(req)) as Record<string, unknown> | null | undefined;
  if (b === null || b === undefined || typeof b !== "object") return send(res, 400, { error: "bad_request" });
  const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
  if (url === "/admin/issue") {
    const f = b["features"];
    const features = Array.isArray(f) && f.length <= 64 && f.every((x) => text(x, 64)) ? (f as string[]) : [];
    const seats = b["seats"];
    if (!text(b["customer"], 200) || typeof seats !== "number" || !Number.isSafeInteger(seats) || seats < 1 || seats > 1_000_000)
      return send(res, 400, { error: "bad_request" });
    return send(res, 200, svc.issue({ customer: b["customer"], seats, features }));
  }
  if (url === "/admin/revoke") return text(b["id"], 64) && svc.revoke(b["id"]) ? send(res, 200, { ok: true }) : send(res, 404, { error: "unknown_license" });
  if (url === "/admin/rebind") return text(b["id"], 64) && svc.rebind(b["id"]) ? send(res, 200, { ok: true }) : send(res, 404, { error: "unknown_license" });
  if (url === "/admin/file") {
    const days = b["days"];
    if (days !== undefined && !(typeof days === "number" && Number.isSafeInteger(days) && days >= 1 && days <= MAX_FILE_DAYS))
      return send(res, 400, { error: "bad_request" });
    const file = text(b["id"], 64) && text(b["spaceKey"], 64) ? svc.fileFor(b["id"], b["spaceKey"], days) : null;
    return file === null ? send(res, 404, { error: "unknown_license" }) : send(res, 200, { license: file });
  }
  return send(res, 404, { error: "not_found" });
}
