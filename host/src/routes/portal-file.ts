// GET /portal/files/<token>: the address portal.file_link gives an outside client. It downloads the one file the link was made for.
// The portal module decides whether the link still works; every refusal is the same plain 404, so the address cannot be used to learn which files or accounts exist.
// The file is always a download, never shown in this origin, and nothing about the token is logged here.
import type http from "node:http";
import { sourceOfReq } from "../daemon/preauth.ts";
import { createRateLimiter } from "../invoke.ts";

export interface OpenedFile {
  name: string;
  mime: string;
  base64: string;
}

export interface PortalFileRouteDeps {
  /** portal.file_open as the host. Null when the link does not work, for any reason. */
  open(token: string): Promise<OpenedFile | null>;
  /** The daemon clock, for the rate limit. */
  now(): number;
}

const PATH = /^\/portal\/files\/([A-Za-z0-9_-]{1,200})$/;

const HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
} as const;

const MIME = /^[\w.+-]+\/[\w.+-]+$/;

/** A header value for a download name a person chose: a plain ASCII form, and the exact name for browsers that read it. */
export function attachment(name: string): string {
  const plain = name.replace(/[^\x20-\x7e]|["\\]/g, "_") || "file";
  const exact = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${plain}"; filename*=UTF-8''${exact}`;
}

function text(res: http.ServerResponse, status: number, body: string, extra: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", ...HEADERS, ...extra });
  res.end(body);
}

const notFound = (res: http.ServerResponse): void =>
  text(res, 404, "This link does not work. It is wrong or has expired. Ask for a new one.");

/** A request hook like the share route: true when the request was for a file link and has been answered. */
export function createPortalFileRoute(deps: PortalFileRouteDeps): {
  handle(req: http.IncomingMessage, res: http.ServerResponse): boolean;
} {
  const limiter = createRateLimiter();
  return {
    handle(req, res) {
      const m = PATH.exec((req.url ?? "").split("?")[0] ?? "");
      if (!m) return false;
      if (req.method !== "GET" && req.method !== "HEAD") {
        text(res, 405, "Only reading is allowed.", { allow: "GET, HEAD" });
        return true;
      }
      if (!limiter.take(`portal-file:${sourceOfReq(req)}`, { n: 30, perSeconds: 60 }, deps.now())) {
        text(res, 429, "Too many tries. Wait a minute and try again.", { "retry-after": "60" });
        return true;
      }
      deps
        .open(m[1] ?? "")
        .then((file) => {
          if (!file) return notFound(res);
          const bytes = Buffer.from(file.base64, "base64");
          res.writeHead(200, {
            ...HEADERS,
            "content-type": MIME.test(file.mime) ? file.mime : "application/octet-stream",
            "content-length": bytes.byteLength,
            "content-disposition": attachment(file.name),
          });
          res.end(req.method === "HEAD" ? undefined : bytes);
        })
        .catch(() => notFound(res));
      return true;
    },
  };
}
