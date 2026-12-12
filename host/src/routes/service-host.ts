// The service host (a Site that points at a service on this server, opened by Vyre's own sign-in): <name>-<slug>.vyre.run for a Space reached through the relay (meier-docs.vyre.run), <slug>.s.localhost:<port> on this computer
// (lib/service-host.ts). A service is a whole app with its own login, cookies and root-absolute paths, so it gets an origin of its own and is served at the ROOT of it: nothing is rewritten.
//   /x/<code>   the one-time code the app minted for the signed-in person (sites.artifact_open): traded for `__vyre_s`, an HttpOnly Secure SameSite=Lax cookie of this host only, and the browser goes on to /.
//   anything    the service itself, for a browser holding that session. Access is asked again on every request (a member of the Space, the site live and not taken down, the service still approved), so a
//               person removed is out at once and a stranger never reaches the service: it is not dialled for them.
// The app sees its own cookies and nothing of Vyre's session; what it sets stays on this host (Domain is removed). It gets no sandbox policy: the isolation is the origin itself, shared with no other page.
import type http from "node:http";
import { cookieOf } from "./site-host.ts";
import { HOST_CHECK_PATH } from "./artifact-host.ts";
import type { ServedSite } from "./public-path.ts";
import type { PortRequest, PortSink } from "../seams/port-fetch.ts";
import { safeUrl } from "../safe-url.ts";
import { clientOf } from "../daemon/proxy-trust.ts";
import { parseService, serviceSlugOfHost } from "../../../lib/service-host.ts";

export const SERVICE_COOKIE = "__vyre_s";
const CODE = /^\/x\/([0-9a-f]{48})\/?$/;
/** A request body is held whole on its way (the relay carries it whole too): up to this much. */
export const SERVICE_BODY_MAX = 64 * 1024 * 1024;
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);
/** What the browser's request brings to the service: its own headers, never Vyre's session (the cookie is rewritten below), never what says who the visitor is to Vyre. */
const TO_SERVICE = new Set([
  "accept",
  "accept-language",
  "authorization",
  "cache-control",
  "content-type",
  "if-match",
  "if-modified-since",
  "if-none-match",
  "if-unmodified-since",
  "origin",
  "pragma",
  "range",
  "referer",
  "user-agent",
  "x-file-name",
  "x-requested-with",
]);
const TO_SERVICE_PREFIX = ["next-", "rsc", "x-nextjs-", "x-csrf", "x-xsrf", "sec-fetch-"];
/** What must not be copied from the service's answer: hop-by-hop headers, and what this route sets itself. */
const NOT_FROM_SERVICE = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "set-cookie",
  "x-robots-tag",
]);

export interface ServiceHostDeps {
  /** This Space's artifact host (the service host is derived from it), or null where none is set up. */
  artifactHost(): string | null;
  /** The app's own origins, which may frame a service: this Space's address and the desktop app's. */
  appOrigins(): string[];
  appOrigin(): string | null;
  /** The site whose short name (slug) the host carries, or null. */
  siteIdOf(slug: string): string | null;
  exchange(code: string): Promise<{ siteId: string; token: string; maxAgeSeconds: number } | null>;
  /** The site and its service, for this session, only while the person may still reach it (the same question the artifact host asks). */
  session(siteId: string, token: string): Promise<(ServedSite & { target: { service?: string } }) | null>;
  /** One request to the service the target names. */
  fetch(target: { service?: string }, request: PortRequest, sink: PortSink): Promise<void>;
  /** This Space's marker for the host check, as the artifact host answers it. */
  marker(): string;
}

/** Where on the service a person was going: a path on that service, never another address. */
export function nextPathOf(value: string | null): string {
  const v = value ?? "";
  return v.startsWith("/") && !v.startsWith("//") && !v.includes("\\") && !/[\r\n]/.test(v) && v.length <= 2000
    ? v
    : "/";
}

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Set-Cookie lines of the service: host-only (no Domain), Secure where the host is https, and never the name Vyre's own session uses. */
export function cookiesOf(lines: readonly string[], secure: boolean): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const parts = line.split(";").map((p) => p.trim());
    const [pair, ...attrs] = parts;
    if (!pair || pair.split("=")[0]!.trim() === SERVICE_COOKIE) continue;
    const kept = attrs.filter((a) => a !== "" && !/^domain\s*=/i.test(a));
    if (secure && !kept.some((a) => /^secure$/i.test(a))) kept.push("Secure");
    out.push([pair, ...kept].join("; "));
  }
  return out;
}

/** A Location the service wrote for itself (its own host and port) is the service host's. A relative one, or another site's, stays as it is. */
export function locationOf(value: string, service: string, host: string, secure: boolean): string {
  const s = parseService(service);
  if (!s) return value;
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return value;
  }
  const sameHost = u.hostname.replace(/^\[|\]$/g, "").toLowerCase() === s.host;
  const port = u.port === "" ? (u.protocol === "https:" ? 443 : 80) : Number(u.port);
  if (!sameHost || port !== s.port) return value;
  return `${secure ? "https" : "http"}://${host}${u.pathname}${u.search}${u.hash}`;
}

export function createServiceHostRoute(d: ServiceHostDeps): {
  handle(req: http.IncomingMessage, res: http.ServerResponse): boolean;
} {
  const ancestors = (): string => `frame-ancestors ${d.appOrigins().join(" ")}`;
  const framed = (req: http.IncomingMessage): boolean => req.headers["sec-fetch-dest"] === "iframe";
  /** A person looking at a page: a top-level navigation (never a frame, a script, an image or a fetch). */
  const navigating = (req: http.IncomingMessage, method: string): boolean =>
    (method === "GET" || method === "HEAD") &&
    !framed(req) &&
    (req.headers["sec-fetch-mode"] === "navigate" ||
      req.headers["sec-fetch-dest"] === "document" ||
      (req.headers["sec-fetch-mode"] === undefined && String(req.headers.accept ?? "").includes("text/html")));
  const say = (
    req: http.IncomingMessage,
    res: http.ServerResponse,
    status: number,
    title: string,
    text: string,
    link?: { href: string; label: string },
  ): void => {
    const shown = framed(req) ? undefined : link;
    const body = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="vyre-artifact-host" content="1"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>html{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem}a{color:inherit}</style><body><h1>${esc(title)}</h1><p>${esc(text)}</p>${shown ? `<p><a href="${esc(shown.href)}">${esc(shown.label)}</a></p>` : ""}`;
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
      "referrer-policy": "no-referrer",
      "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; ${ancestors()}`,
      "content-length": Buffer.byteLength(body),
    });
    res.end(body);
  };
  return {
    handle(req, res) {
      const ah = d.artifactHost();
      const asked = String(req.headers.host ?? "")
        .toLowerCase()
        .replace(/\.$/, "");
      // a local host is matched with its port; every other host by name, as Caddy and the relay hand it over
      const local = ah !== null && /^a\.localhost(:\d+)?$/.test(ah);
      const slug = serviceSlugOfHost(ah, local ? asked : asked.replace(/:\d+$/, ""));
      if (slug === null) return false;
      const secure = !/(^|\.)localhost(:\d+)?$/.test(asked);
      const url = safeUrl(req.url, `https://${asked}`);
      const method = (req.method ?? "GET").toUpperCase();
      if (url.pathname === HOST_CHECK_PATH) {
        const body = `vyre-artifact-host ${d.marker()}`;
        res.writeHead(method === "GET" || method === "HEAD" ? 200 : 405, {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store",
          "x-robots-tag": "noindex",
          "content-length": Buffer.byteLength(body),
        });
        res.end(method === "HEAD" ? undefined : body);
        return true;
      }
      const siteId = d.siteIdOf(slug);
      const code = CODE.exec(url.pathname);
      if (code) {
        if (method !== "GET") {
          res.writeHead(405, { allow: "GET", "content-length": "0" });
          res.end();
          return true;
        }
        const embed = url.searchParams.get("embed") === "1";
        void d
          .exchange(code[1] as string)
          .then((got) => {
            if (!got || got.siteId !== siteId) {
              say(
                req,
                res,
                404,
                "This link has ended",
                "It was good for one use. Open the page from Vyre again.",
                d.appOrigin() ? { href: d.appOrigin() as string, label: "Open Vyre" } : undefined,
              );
              return;
            }
            // inside the desktop app's viewer the page is framed from the app's origin, where a Lax cookie is not sent: that one use is partitioned to the framing app
            const attrs = secure
              ? embed
                ? "Secure; SameSite=None; Partitioned"
                : "Secure; SameSite=Lax"
              : embed
                ? "SameSite=None; Secure; Partitioned"
                : "SameSite=Lax";
            res.writeHead(302, {
              location: nextPathOf(url.searchParams.get("next")),
              "set-cookie": `${SERVICE_COOKIE}=${got.token}; Path=/; HttpOnly; ${attrs}; Max-Age=${got.maxAgeSeconds}`,
              "cache-control": "no-store",
              "referrer-policy": "no-referrer",
              "content-length": "0",
            });
            res.end();
          })
          .catch(() => say(req, res, 502, "Not answering", "Try again soon."));
        return true;
      }
      const session = cookieOf(req.headers.cookie, SERVICE_COOKIE);
      void (async () => {
        const got = siteId && session ? await d.session(siteId, session) : null;
        // A visit with no session here (a bookmark, a typed address, a link) is not a dead end: a person looking at a page goes to this Space's own address, which signs them in if need be and sends
        // them back with a code (/open/site/<slug>, apps/app/src/open-service). What is fetched by the page itself, or framed, is still refused: it has no person looking at it. A stranger gets the
        // Space's sign-in there and nothing from the service.
        // a Space on this computer has no public address: its own is the loopback one it was opened at
        const port = /:(\d+)$/.exec(asked)?.[1];
        const back = d.appOrigin() ?? (local && port ? `http://127.0.0.1:${port}` : null);
        if (!got && back && navigating(req, method)) {
          const here = `${url.pathname}${url.search}`;
          res.writeHead(302, {
            location: `${back}/open/site/${slug}${here === "/" ? "" : `?next=${encodeURIComponent(here)}`}`,
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
            "content-length": "0",
          });
          res.end();
          return;
        }
        if (!got || !got.live || got.blocked || got.target.service === undefined) {
          say(
            req,
            res,
            403,
            "You don't have access to this page",
            "Open it from Vyre. If it is not shared with you, ask the person who runs it.",
            d.appOrigin() && siteId
              ? { href: `${d.appOrigin() as string}/a/${siteId}`, label: "Open it in Vyre" }
              : undefined,
          );
          return;
        }
        if (!METHODS.has(method)) {
          res.writeHead(405, { allow: [...METHODS].join(", "), "content-length": "0" });
          res.end();
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        if (method !== "GET" && method !== "HEAD") {
          for await (const c of req) {
            size += (c as Buffer).length;
            if (size > SERVICE_BODY_MAX) {
              say(req, res, 413, "That is too large", "This page takes up to 64 MB at a time.");
              return;
            }
            chunks.push(c as Buffer);
          }
        }
        const headers: Record<string, string> = {
          host: asked,
          "x-forwarded-host": asked,
          "x-forwarded-proto": secure ? "https" : "http",
          "x-forwarded-for": clientOf(req).address,
        };
        for (const [k, v] of Object.entries(req.headers))
          if (typeof v === "string" && (TO_SERVICE.has(k) || TO_SERVICE_PREFIX.some((p) => k.startsWith(p))))
            headers[k] = v;
        // the app's own cookies, and not Vyre's session
        const cookie = String(req.headers.cookie ?? "")
          .split(";")
          .map((c) => c.trim())
          .filter((c) => c !== "" && c.split("=")[0] !== SERVICE_COOKIE)
          .join("; ");
        if (cookie) headers["cookie"] = cookie;
        const target = got.target.service;
        let started = false;
        await d.fetch(
          got.target,
          { method, path: `${url.pathname}${url.search}`, headers, body: new Uint8Array(Buffer.concat(chunks)) },
          {
            head(status, from, setCookies) {
              started = true;
              const out: http.OutgoingHttpHeaders = {};
              for (const [k, v] of Object.entries(from)) {
                const key = k.toLowerCase();
                if (NOT_FROM_SERVICE.has(key)) continue;
                out[key] = key === "location" ? locationOf(v, target, asked, secure) : v;
              }
              const own = typeof out["content-security-policy"] === "string" ? out["content-security-policy"] : "";
              out["content-security-policy"] = own ? `${own}, ${ancestors()}` : ancestors();
              out["x-robots-tag"] = "noindex";
              out["x-content-type-options"] = out["x-content-type-options"] ?? "nosniff";
              const jar = cookiesOf(setCookies ?? [], secure);
              if (jar.length) out["set-cookie"] = jar;
              res.writeHead(status, out);
            },
            data: (c) => {
              res.write(c);
            },
            end: () => {
              res.end();
            },
            fail() {
              if (started) res.destroy();
              else
                say(
                  req,
                  res,
                  502,
                  "Not answering",
                  "The service behind this address is not answering. Try again soon.",
                );
            },
          },
        );
      })().catch(() => {
        if (!res.headersSent) say(req, res, 502, "Not answering", "Try again soon.");
        else res.end();
      });
      return true;
    },
  };
}
