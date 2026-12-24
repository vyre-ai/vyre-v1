// A real headless Chromium and a tiny web server that records every request it receives, for the tests that prove what a page can and cannot do. Playwright is used only to start the
// browser and to speak the DevTools protocol to it (a CDP session has the same `send(method, params)` shape as agentd's own connection). The server answers /page/<name> with the page
// a test registered, and answers every other path with an empty 200 after writing it to `seen`.
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import { chromium } from "playwright-core";
import type { Browser, CDPSession, Page } from "playwright-core";

export interface Seen {
  method: string;
  url: string;
  body: string;
}
export interface Kit {
  origin: string;
  /** Every request the server received, in order, other than the page loads themselves. */
  seen: Seen[];
  /** Serve a page without opening it anywhere; the address to open it at. */
  serve(html: string): string;
  page(html: string, path?: string): Promise<Page>;
  cdp(page: Page): Promise<CDPSession>;
  close(): Promise<void>;
}

const readBody = (r: IncomingMessage): Promise<string> =>
  new Promise((ok) => {
    const parts: Buffer[] = [];
    r.on("data", (c: Buffer) => parts.push(c));
    r.on("end", () => ok(Buffer.concat(parts).toString("utf8")));
  });

export async function kit(): Promise<Kit> {
  const pages = new Map<string, string>();
  const seen: Seen[] = [];
  const server: Server = createServer(async (req, res) => {
    const url = req.url ?? "/";
    const body = await readBody(req);
    const html = req.method === "GET" ? pages.get(url.split("?")[0] ?? "") : undefined;
    if (html !== undefined) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "access-control-allow-origin": "*" });
      res.end(html);
      return;
    }
    if (url !== "/favicon.ico") seen.push({ method: req.method ?? "GET", url, body });
    res.writeHead(200, { "content-type": "text/plain", "access-control-allow-origin": "*" });
    res.end("ok");
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;
  const browser: Browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  let n = 0;
  return {
    origin,
    seen,
    serve(html) {
      const at = `/page/${++n}`;
      pages.set(at, html);
      return `${origin}${at}`;
    },
    async page(html, path) {
      const at = path ?? `/page/${++n}`;
      pages.set(at, html);
      const p = await context.newPage();
      await p.goto(`${origin}${at}`);
      return p;
    },
    cdp: (p) => context.newCDPSession(p),
    async close() {
      await browser.close();
      await new Promise<void>((ok) => server.close(() => ok()));
    },
  };
}
