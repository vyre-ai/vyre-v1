// The public path in the daemon: nothing that names a person gets in, nothing the browser applies to the origin gets out, and nothing under /p/ falls through to a signed-in route.
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { APP_FRAME_ANCESTORS, createPublicPathRoute, formTarget, PUBLIC_SANDBOX } from "./public-path.ts";
import { publicPathOk } from "../seams/relay.ts";
import { PROOF_HEADER, proofFor, takeVisitor } from "../seams/visitor-proof.ts";

async function serve(
  inner: { handle(req: http.IncomingMessage, res: http.ServerResponse): boolean } | null,
): Promise<{ url: string; fell: string[]; close(): Promise<void> }> {
  const fell: string[] = [];
  const route = createPublicPathRoute({ forms: () => inner, origin: () => "https://harbor.vyre.run" });
  const server = http.createServer((req, res) => {
    // the relay vouches for the visitor it saw and the daemon reads that first (seams/visitor-proof.ts): a request that names a visitor here stands for one the relay forwarded
    const said = req.headers["x-vyre-visitor"];
    if (typeof said === "string") req.headers[PROOF_HEADER] = proofFor(said);
    takeVisitor(req);
    if (route.handle(req, res)) return;
    fell.push(req.url ?? "");
    res.writeHead(200);
    res.end("the app");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    fell,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

test("formTarget: each op of a form page goes to its one handler, with its method, and anything else goes nowhere", () => {
  const u = (s: string): URL => new URL(s, "http://x");
  assert.equal(formTarget("GET", false, "quote", u("/p/forms/quote?t=abc")), "/f/quote?t=abc");
  assert.equal(formTarget("GET", true, "meet", u("/p/forms/book/meet")), "/book/meet");
  assert.equal(formTarget("POST", false, "quote", u("/p/forms/quote?op=submit")), "/f/submit");
  assert.equal(formTarget("POST", false, "quote", u("/p/forms/quote?op=upload&t=abc")), "/f/upload/quote?t=abc");
  assert.equal(formTarget("POST", true, "meet", u("/p/forms/book/meet?op=create")), "/book/create");
  assert.equal(
    formTarget("GET", true, "meet", u("/p/forms/book/meet?op=availability&slug=meet&tz=UTC")),
    "/book/availability?slug=meet&tz=UTC",
  );
  assert.equal(formTarget("POST", false, "quote", u("/p/forms/quote")), null);
  assert.equal(formTarget("GET", false, "quote", u("/p/forms/quote?op=submit")), null);
  assert.equal(formTarget("POST", true, "quote", u("/p/forms/quote?op=submit")), null);
  assert.equal(formTarget("POST", false, "quote", u("/p/forms/quote?op=anything")), null);
});

test("/p/forms: Cookie, Authorization and a forged address never reach the form; the visitor the relay saw does; Set-Cookie never leaves; the sandbox joins the page's own policy", async () => {
  let seen: http.IncomingHttpHeaders = {};
  let path = "";
  const s = await serve({
    handle(req, res) {
      seen = { ...req.headers };
      path = req.url ?? "";
      res.setHeader("set-cookie", "a=1");
      res.writeHead(200, {
        "content-security-policy": "default-src 'none'",
        "set-cookie": "b=2",
        "content-type": "text/html",
      });
      res.end("form");
      return true;
    },
  });
  try {
    const r = await fetch(`${s.url}/p/forms/quote?t=abc`, {
      headers: {
        cookie: "s=1",
        authorization: "Bearer stolen",
        "x-forwarded-for": "1.2.3.4",
        "x-vyre-public-base": "/evil",
        "x-vyre-visitor": "203.0.113.7",
      },
    });
    assert.equal(await r.text(), "form");
    assert.equal(path, "/f/quote?t=abc");
    for (const h of ["cookie", "authorization", "x-vyre-visitor", PROOF_HEADER])
      assert.equal(seen[h], undefined, `${h} never reaches the form`);
    assert.equal(seen["x-forwarded-for"], "203.0.113.7");
    assert.equal(seen["x-vyre-public-base"], "/p/forms/quote");
    assert.equal(seen["x-vyre-public-origin"], "https://harbor.vyre.run");
    assert.equal(r.headers.get("set-cookie"), null);
    assert.equal(r.headers.get("content-security-policy"), `default-src 'none', ${PUBLIC_SANDBOX}`);
    assert.ok(!PUBLIC_SANDBOX.includes("allow-same-origin"));
    assert.equal(r.headers.get("x-robots-tag"), "noindex");
  } finally {
    await s.close();
  }
});

test("nothing under /p/ falls through to a route behind it, and everything else does", async () => {
  const s = await serve({
    handle() {
      return false;
    },
  });
  try {
    for (const p of ["/p", "/p/", "/p/v1/identity.whoami", "/p/forms/quote/extra", "/p/forms/Bad_Slug"]) {
      const r = await fetch(`${s.url}${p}`);
      assert.equal(r.status, 404, p);
      assert.ok(String(r.headers.get("content-security-policy")).includes(PUBLIC_SANDBOX), p);
    }
    assert.equal((await fetch(`${s.url}/p/forms/quote`)).status, 404, "a form the handler does not know");
    assert.deepEqual(s.fell, []);
    assert.equal(await (await fetch(`${s.url}/f/quote`)).text(), "the app");
    assert.deepEqual(s.fell, ["/f/quote"]);
  } finally {
    await s.close();
  }
});

test("publicPathOk: the box passes only the plain public path to the gateway", () => {
  for (const p of ["/p", "/p/", "/p/forms/quote?op=submit&x=..%2f", "/p/site/a/b.css"]) assert.ok(publicPathOk(p), p);
  for (const p of [
    "/",
    "/v1/identity.whoami",
    "/pp",
    "/p/../v1/x",
    "/p/%2e%2e/v1/x",
    "/p/.%2e/v1/x",
    "/p/..%2fv1",
    "/p/a%2Fb",
    "/p/a%5cb",
    "/p/a\\b",
    `/p/${"a".repeat(5000)}`,
  ])
    assert.ok(!publicPathOk(p), p);
});

test("an artifact's plain address opens the app, and only a token below it serves anything", async () => {
  const s = await serve(null);
  try {
    const r = await fetch(`${s.url}/a/sit_abc`, { redirect: "manual" });
    assert.equal(r.status, 302);
    assert.equal(r.headers.get("location"), "/#subject=artifact:sit_abc");
    // a link that is not an artifact's is a page, never the gateway's raw JSON
    for (const bad of ["/a/", "/a/nothing", "/a/not_a_sit_id/"]) {
      const odd = await fetch(`${s.url}${bad}`);
      assert.equal(odd.status, 404, bad);
      assert.match(String(odd.headers.get("content-type")), /text\/html/, bad);
      assert.match(await odd.text(), /This is not a page address/, bad);
    }
    // a token in the address is gone: the public path answers nothing for it
    const miss = await fetch(`${s.url}/a/sit_abc/k/${"0".repeat(48)}/`);
    assert.ok(
      !(await miss.text()).includes("the page"),
      "the public path serves no artifact for it; the app takes the request",
    );
    assert.match(
      APP_FRAME_ANCESTORS,
      /^frame-ancestors 'self' tauri:\/\/localhost http:\/\/tauri\.localhost https:\/\/tauri\.localhost$/,
    );
    assert.ok(
      !String((await fetch(`${s.url}/p/nothing/`)).headers.get("content-security-policy")).includes("frame-ancestors"),
    );
  } finally {
    await s.close();
  }
});

test("the desktop shell's own CSP lets its artifact viewer frame a Space's address (it fell back to default-src 'self' and the frame was blank)", async () => {
  const { readFileSync } = await import("node:fs");
  const conf = JSON.parse(
    readFileSync(new URL("../../../apps/desktop/src-tauri/tauri.conf.json", import.meta.url), "utf8"),
  ) as { app?: { security?: { csp?: string } } };
  const csp = conf.app?.security?.csp ?? "";
  const frame = /(?:^|;)\s*frame-src ([^;]+)/.exec(csp)?.[1] ?? "";
  assert.ok(frame.split(/\s+/).includes("https:"), `frame-src names https: (a Space's own address); csp: ${csp}`);
  assert.ok(
    frame.split(/\s+/).includes("http://a.localhost:*"),
    "and a.localhost, where a Space on this computer serves its artifacts",
  );
  assert.ok(!/frame-src[^;]*\*(?:\s|;|$)/.test(csp.replace(/:\*/g, "")), "no bare wildcard");
});

test("a guest's huddle page keeps its own origin, for the microphone, and nothing else is let through: no popups, forms or downloads; every other public page stays sandboxed without it", async () => {
  const hits: string[] = [];
  const route = createPublicPathRoute({
    forms: () => null,
    origin: () => null,
    huddle: () => ({
      handle(_req, res, token) {
        hits.push(token);
        res.writeHead(200, { "content-security-policy": "default-src 'none'" });
        res.end("page");
      },
    }),
    sign: () => ({
      handle(_req, res) {
        res.writeHead(200);
        res.end("sign");
      },
    }),
  });
  const server = http.createServer((req, res) => void route.handle(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const h = await fetch(`${base}/p/huddle/${"A".repeat(43)}/`);
    const csp = String(h.headers.get("content-security-policy"));
    assert.ok(/sandbox allow-scripts allow-same-origin(,|$)/.test(csp), csp);
    assert.ok(!/allow-popups|allow-forms|allow-downloads/.test(csp), csp);
    assert.ok(csp.includes("default-src 'none'"), "its own policy is kept beside the sandbox");
    const s = await fetch(`${base}/p/sign/${"B".repeat(43)}/`);
    const scsp = String(s.headers.get("content-security-policy"));
    assert.ok(scsp.includes(PUBLIC_SANDBOX) && !scsp.includes("allow-same-origin"), scsp);
    assert.deepEqual(hits, ["A".repeat(43)]);
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

test("a server reached directly answers the browser's question before a form, upload or booking is sent, and for no other address", async () => {
  const asked: string[] = [];
  const route = createPublicPathRoute({
    forms: () => ({ handle: (req: http.IncomingMessage) => (asked.push(req.url ?? ""), false) }),
    origin: () => "https://forms.example.com",
  });
  const server = http.createServer((req, res) => {
    if (!route.handle(req, res)) {
      res.writeHead(599);
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    for (const p of ["/p/forms/quote?op=submit", "/p/forms/quote?op=upload", "/p/forms/book/meet?op=create"]) {
      const r = await fetch(at + p, { method: "OPTIONS", headers: { origin: "null" } });
      assert.equal(r.status, 204, p);
      assert.equal(r.headers.get("access-control-allow-origin"), "*", p);
      assert.equal(r.headers.get("access-control-allow-methods"), "GET, HEAD, POST, OPTIONS", p);
      assert.equal(r.headers.get("access-control-allow-headers"), "content-type, x-file-name", p);
      assert.equal(r.headers.get("access-control-allow-credentials"), null, p);
    }
    assert.deepEqual(asked, [], "the question itself reaches no form");
    for (const p of ["/v1/identity/whoami", "/f/submit", "/p/some-site/api"]) {
      const r = await fetch(at + p, { method: "OPTIONS", headers: { origin: "null" } });
      assert.equal(r.headers.get("access-control-allow-methods"), null, p);
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
