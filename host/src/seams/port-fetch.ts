// One HTTP request to a port on a computer, by address. The Space uses it for a computer on its own machine and a node uses it for one of its own: the site's code is never in this process, only its bytes pass.
import http from "node:http";

export interface PortRequest {
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: Uint8Array | undefined;
}
export interface PortSink {
  /** `setCookies` is the answer's Set-Cookie lines, one each (a header with several values does not fit `headers`); only a service answer (dialService) has them */
  head(status: number, headers: Record<string, string>, setCookies?: string[]): void;
  data(chunk: Buffer): void;
  end(): void;
  fail(reason: string): void;
}

const PORT_MS = 30_000;

export function dialPort(address: string, port: number, r: PortRequest, sink: PortSink, timeoutMs = PORT_MS): void {
  const headers = { ...r.headers, ...(r.body?.length ? { "content-length": String(r.body.length) } : {}) };
  const req = http.request(
    { host: address, port, method: r.method, path: r.path, headers, timeout: timeoutMs },
    (res) => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) if (typeof v === "string") out[k] = v;
      sink.head(res.statusCode ?? 502, out);
      res.on("data", (c: Buffer) => sink.data(c));
      res.on("end", () => sink.end());
      res.on("error", () => sink.fail("the response was cut"));
    },
  );
  req.on("timeout", () => req.destroy(new Error("the port did not answer in time")));
  req.on("error", (e) => sink.fail(e.message));
  req.end(r.body?.length ? Buffer.from(r.body) : undefined);
}

/** A service on this server, called with a request as the browser made it: the methods an app uses, a body of up to SERVICE_BODY_MAX, an answer that may set several cookies, and a long wait for a slow page. */
export const SERVICE_MS = 120_000;
export function dialService(host: string, port: number, r: PortRequest, sink: PortSink, timeoutMs = SERVICE_MS): void {
  const headers: Record<string, string> = { ...r.headers };
  delete headers["content-length"];
  if (r.body?.length) headers["content-length"] = String(r.body.length);
  const req = http.request(
    { host: host.replace(/^\[|\]$/g, ""), port, method: r.method, path: r.path, headers, timeout: timeoutMs },
    (res) => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers))
        if (k !== "set-cookie") out[k] = Array.isArray(v) ? v.join(", ") : String(v ?? "");
      sink.head(res.statusCode ?? 502, out, res.headers["set-cookie"] ?? []);
      res.on("data", (c: Buffer) => sink.data(c));
      res.on("end", () => sink.end());
      res.on("error", () => sink.fail("the response was cut"));
    },
  );
  req.on("timeout", () => req.destroy(new Error("the service did not answer in time")));
  req.on("error", (e) => sink.fail(e.message));
  req.end(r.body?.length ? Buffer.from(r.body) : undefined);
}
