// The artifact host (artifact-host.ts): a one-time code becomes a cookie session of this host only, the clean address serves the page to that session, access is asked on every request, and a browser
// without the session is told it has no access. Nothing here touches the app's origin: another host is not ours.
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { ARTIFACT_COOKIE, createArtifactHostRoute } from "./artifact-host.ts";
import { PUBLIC_SANDBOX } from "./public-path.ts";

const HOST = "northwind-a.vyre.run";
const APP = "https://northwind.vyre.run";

function rig() {
  const codes = new Map<string, { siteId: string; at: number }>();
  const sessions = new Map<string, { siteId: string; person: string }>();
  const shared = new Set<string>(["usr_alina"]);
  let now = 1_000;
  const route = createArtifactHostRoute({
    host: () => HOST,
    marker: () => "mark-1",
    appOrigin: () => APP,
    appOrigins: () => [APP, "tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"],
    exchange: async (code) => {
      const c = codes.get(code);
      codes.delete(code); // single use
      if (!c || now - c.at > 60_000) return null;
      const token = `s${sessions.size}`.padEnd(48, "0");
      sessions.set(token, { siteId: c.siteId, person: "usr_alina" });
      return { siteId: c.siteId, token, maxAgeSeconds: 43_200 };
    },
    // access is asked on every request: the person must still be on the share
    artifact: async (siteId, token) => {
      const s = sessions.get(token);
      return s && s.siteId === siteId && shared.has(s.person)
        ? { siteId, access: "private", live: true, blocked: false, target: { folderId: "fld_a" } }
        : null;
    },
    serving: {
      forms: () => null,
      origin: () => APP,
      fetch: async (_t, _r, sink) => sink.fail("none"),
      file: async (_f, rel) => ({ mime: "text/html", bytes: new TextEncoder().encode(`<p>page ${rel}</p>`) }),
    } as never,
  });
  const server = http.createServer((req, res) => {
    if (route.handle(req, res)) return;
    res.writeHead(200);
    res.end("the app");
  });
  return new Promise<{
    url: string;
    codes: typeof codes;
    shared: typeof shared;
    tick(ms: number): void;
    get(path: string, h?: Record<string, string>): Promise<Response>;
    close(): Promise<void>;
  }>((ok) => {
    server.listen(0, "127.0.0.1", () => {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      ok({
        url,
        codes,
        shared,
        tick: (ms) => {
          now += ms;
        },
        get: (p, h = {}) => raw(url, p, { host: HOST, ...h }),
        close: () =>
          new Promise<void>((r) => {
            server.closeAllConnections();
            server.close(() => r());
          }),
      });
    });
  });
}
/** A request with a Host of our choosing (fetch will not send one). Answers as a Response. */
function raw(base: string, path: string, headers: Record<string, string>): Promise<Response> {
  return new Promise((ok, fail) => {
    const u = new URL(base);
    const r = http.request({ host: u.hostname, port: u.port, path, method: "GET", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const h = new Headers();
        for (const [k, v] of Object.entries(res.headers))
          for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) h.append(k, x);
        ok(
          new Response([204, 304].includes(res.statusCode ?? 0) ? null : Buffer.concat(chunks), {
            status: res.statusCode ?? 0,
            headers: h,
          }),
        );
      });
    });
    r.on("error", fail);
    r.end();
  });
}
const CODE = "a".repeat(48);
const cookieOf = (r: Response): string => /__vyre_a=([^;]+)/.exec(r.headers.get("set-cookie") ?? "")?.[1] ?? "";

test("the code is single use: the first trade sets an HttpOnly Secure Lax cookie and lands on the clean address, the second finds nothing", async () => {
  const s = await rig();
  try {
    s.codes.set(CODE, { siteId: "sit_one", at: 1_000 });
    const first = await s.get(`/x/${CODE}`);
    assert.equal(first.status, 302);
    assert.equal(first.headers.get("location"), "/sit_one/");
    const set = first.headers.get("set-cookie") ?? "";
    assert.match(
      set,
      new RegExp(`^${ARTIFACT_COOKIE}=[0-9a-z]{48}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=43200$`),
    );
    assert.ok(!(first.headers.get("location") ?? "").includes(CODE), "no code in the address it lands on");
    assert.equal((await s.get(`/x/${CODE}`)).status, 404, "a second use is refused");
    // the desktop viewer frames it from another origin: that one is partitioned, never plain third-party
    s.codes.set("b".repeat(48), { siteId: "sit_one", at: 1_000 });
    assert.match(
      (await s.get(`/x/${"b".repeat(48)}?embed=1`)).headers.get("set-cookie") ?? "",
      /SameSite=None; Partitioned/,
    );
  } finally {
    await s.close();
  }
});

test("a code ends after a minute", async () => {
  const s = await rig();
  try {
    s.codes.set(CODE, { siteId: "sit_one", at: 1_000 });
    s.tick(60_001);
    assert.equal((await s.get(`/x/${CODE}`)).status, 404);
  } finally {
    await s.close();
  }
});

test("the clean address serves the page with the cookie and says no access without it; revoking the share ends it on the next request", async () => {
  const s = await rig();
  try {
    s.codes.set(CODE, { siteId: "sit_one", at: 1_000 });
    const cookie = `${ARTIFACT_COOKIE}=${cookieOf(await s.get(`/x/${CODE}`))}`;
    const page = await s.get("/sit_one/", { cookie });
    assert.equal(page.status, 200);
    assert.match(
      await page.text(),
      /<iframe [^>]*sandbox="[^"]*" srcdoc="<base href=&quot;about:srcdoc&quot;><script>[^<]*<\/script><p>page index.html<\/p>">/,
      "their page, inside a frame of ours, after our script",
    );
    const csp = page.headers.get("content-security-policy") ?? "";
    assert.ok(csp.includes(PUBLIC_SANDBOX) && !csp.includes("allow-same-origin"), "sandboxed like every public page");
    assert.ok(
      csp.includes(
        "frame-ancestors https://northwind.vyre.run tauri://localhost http://tauri.localhost https://tauri.localhost",
      ),
      "framed by the app's origins only",
    );
    const none = await s.get("/sit_one/");
    assert.equal(none.status, 403);
    assert.match(
      await none.text(),
      /You don&#39;t have access to this page.*https:\/\/northwind\.vyre\.run\/a\/sit_one/s,
    );
    assert.equal((await s.get("/sit_two/", { cookie })).status, 403, "that session is for one artifact");
    s.shared.delete("usr_alina");
    assert.equal((await s.get("/sit_one/", { cookie })).status, 403, "removed from the share: out at once");
  } finally {
    await s.close();
  }
});

test("another host is not ours: the app's origin falls through untouched, with its own rules", async () => {
  const s = await rig();
  try {
    const r = await raw(s.url, "/a/sit_one/", {
      host: "northwind.vyre.run",
      cookie: `${ARTIFACT_COOKIE}=${"c".repeat(48)}`,
    });
    assert.equal(await r.text(), "the app");
  } finally {
    await s.close();
  }
});

test("the host check answers this Space's marker with no cookie and no code, on this host only", async () => {
  const s = await rig();
  try {
    const r = await s.get("/.well-known/vyre-artifact-host");
    assert.equal(r.status, 200);
    assert.equal(await r.text(), "vyre-artifact-host mark-1");
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(r.headers.get("set-cookie"), null);
    // another host name is not this route's: it falls through to the app
    assert.equal(
      await (await s.get("/.well-known/vyre-artifact-host", { host: "northwind.vyre.run" })).text(),
      "the app",
    );
  } finally {
    await s.close();
  }
});

test("the app may read this host's plain pages to check it answers: its own origins only, and the page says whose it is", async () => {
  const s = await rig();
  try {
    const gone = "/x/" + "0".repeat(48);
    const ok = await s.get(gone, { origin: APP });
    assert.equal(ok.status, 404);
    assert.equal(ok.headers.get("access-control-allow-origin"), APP);
    assert.equal(ok.headers.get("vary"), "origin");
    assert.match(await ok.text(), /<meta name="vyre-artifact-host" content="1">/);
    const desktop = await s.get(gone, { origin: "tauri://localhost" });
    assert.equal(desktop.headers.get("access-control-allow-origin"), "tauri://localhost");
    for (const o of ["https://evil.example", "null"]) {
      const no = await s.get(gone, { origin: o });
      assert.equal(no.headers.get("access-control-allow-origin"), null, o);
    }
    assert.equal((await s.get(gone)).headers.get("access-control-allow-origin"), null, "no Origin, no header");
    assert.equal(ok.headers.get("access-control-allow-credentials"), null, "never a credentialed read");
  } finally {
    await s.close();
  }
});

test("a spent one-time link inside the app's frame has no 'Open Vyre' link (it would open the app inside itself); on its own it keeps it", async () => {
  const s = await rig();
  try {
    const spent = "/x/" + "b".repeat(48);
    assert.match(await (await s.get(spent)).text(), /Open Vyre/);
    assert.doesNotMatch(await (await s.get(`${spent}?embed=1`)).text(), /Open Vyre|href=/);
    assert.doesNotMatch(await (await s.get(`${spent}?app=1`)).text(), /Open Vyre|href=/, "the desktop app's own page");
    const dead = await s.get(spent, { "sec-fetch-dest": "iframe" });
    assert.equal(dead.status, 404);
    assert.doesNotMatch(await dead.text(), /Open Vyre/);
    const noAccess = await s.get("/sit_one/", { "sec-fetch-dest": "iframe" });
    assert.equal(noAccess.status, 403);
    assert.doesNotMatch(await noAccess.text(), /Open it in Vyre/);
    assert.match(await (await s.get("/sit_one/")).text(), /Open it in Vyre/);
  } finally {
    await s.close();
  }
});
