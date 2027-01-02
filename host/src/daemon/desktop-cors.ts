// Only the packaged desktop origin may cross into a Space API. This never authenticates a request.
// /healthz too (public facts only): the desktop app reads it to tell a Space server on a vyre.run name from a relay phone address (client/src/gateway/space-probe.ts).
import type { IncomingMessage, ServerResponse } from "node:http";
const origins = new Set(["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]);
const methods = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"]);
const headers = new Set(["accept", "authorization", "content-type", "idempotency-key", "x-vyre-trace"]);
// an upload slot or a file's bytes, by the blob's own address and nothing else under /spaces/
const blob = /^\/spaces\/[^/]+\/blobs\/blb_[a-f0-9]{32}$/;
const blobMethods = new Set(["GET", "PUT"]);
export function packagedOrigin(value: string | undefined): value is string {
  return typeof value === "string" && origins.has(value);
}
export function desktopCors(req: IncomingMessage, res: ServerResponse): boolean {
  const pathname = (req.url ?? "").split("?")[0] ?? "";
  const isBlob = blob.test(pathname);
  if (
    !isBlob &&
    pathname !== "/healthz" &&
    !pathname.startsWith("/v1/") &&
    !pathname.startsWith("/sync/") &&
    !pathname.startsWith("/local/vault/key/") &&
    !pathname.startsWith("/vault/key/") &&
    !pathname.startsWith("/local/peers/")
  )
    return false;
  res.setHeader("vary", "Origin");
  const origin = req.headers.origin;
  if (!packagedOrigin(origin)) return false;
  if (req.method === "OPTIONS") {
    const method = req.headers["access-control-request-method"];
    const requested = req.headers["access-control-request-headers"];
    const list =
      typeof requested === "string"
        ? requested
            .split(",")
            .map((h) => h.trim().toLowerCase())
            .filter(Boolean)
        : [];
    if (
      typeof method !== "string" ||
      !(isBlob ? blobMethods : methods).has(method) ||
      Array.isArray(requested) ||
      list.some((h) => !headers.has(h))
    ) {
      res.writeHead(403);
      res.end();
      return true;
    }
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("access-control-allow-methods", method);
    if (list.length) res.setHeader("access-control-allow-headers", list.join(", "));
    // the app remembers this yes for ten minutes, the most its browser keeps; without it every question to a server far away takes two visits
    res.setHeader("access-control-max-age", "600");
    res.setHeader("vary", "Origin, Access-Control-Request-Method, Access-Control-Request-Headers");
    res.writeHead(204);
    res.end();
    return true;
  }
  res.setHeader("access-control-allow-origin", origin);
  res.setHeader("access-control-expose-headers", "x-vyre-trace, retry-after");
  return false;
}
