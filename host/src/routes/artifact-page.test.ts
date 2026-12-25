// The rules on what a source may send back through a closed page (artifact-page.ts): a running app's own headers cannot open it again, and only web pages may run script.
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { closeAnswers } from "./artifact-page.ts";

async function ask(
  status: number,
  headers: Record<string, string>,
  body = "",
): Promise<{ status: number; headers: Headers; body: string }> {
  const server = http.createServer((_q, res) => {
    closeAnswers(res);
    res.writeHead(status, headers);
    res.write(body.slice(0, 3));
    res.end(body.slice(3));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { redirect: "manual" });
    return { status: r.status, headers: r.headers, body: await r.text() };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("an app's own policy, preconnect and refresh headers are dropped", async () => {
  const r = await ask(
    200,
    {
      "content-type": "text/html",
      "Content-Security-Policy": "default-src *",
      link: "<https://evil.example>; rel=preconnect",
      refresh: "0;url=https://evil.example",
      "Connection-Allowlist": "(https://evil.example)",
    },
    "<p>hi</p>",
  );
  assert.match(r.headers.get("content-security-policy") ?? "", /^default-src 'none';.*frame-src 'none'/);
  assert.equal(r.headers.get("connection-allowlist"), "()", "it may connect to nothing, whatever its source says");
  assert.doesNotMatch(r.headers.get("content-security-policy") ?? "", /default-src \*/);
  assert.equal(r.headers.get("link"), null);
  assert.equal(r.headers.get("refresh"), null);
  assert.equal(r.headers.get("x-dns-prefetch-control"), "off");
});

test("a redirect may only stay on this host", async () => {
  for (const to of ["https://evil.example/?d=1", "//evil.example/x", "/\\evil.example", "/\t/evil.example/?d=1", "/\t\\evil.example"])
    assert.equal((await ask(302, { location: to })).headers.get("location"), null, to);
  assert.equal((await ask(302, { location: "/sit_one/next" })).headers.get("location"), "/sit_one/next");
});

test("anything that is not a web page runs no script at all", async () => {
  const r = await ask(200, { "content-type": "image/png" }, "PNG");
  assert.equal(r.body, "PNG");
  assert.equal(r.headers.get("content-disposition"), null);
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  const csp = r.headers.get("content-security-policy") ?? "";
  assert.match(csp, /; sandbox$/);
  assert.doesNotMatch(csp, /script-src/);
});

test("a file that could hold a link is never opened as a page of its own", async () => {
  const xml = await ask(200, { "content-type": "application/xml" }, "<a/>");
  assert.equal(xml.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(xml.body, "<a/>");
  for (const type of ["application/pdf", "application/vnd.unknown", ""]) {
    const r = await ask(200, type ? { "content-type": type } : {}, "x");
    assert.equal(r.headers.get("content-disposition"), "attachment", type);
  }
  const svg = await ask(200, { "content-type": "image/svg+xml" }, "<svg><a href=x /></svg>");
  assert.match(svg.headers.get("content-type") ?? "", /^text\/html/);
  assert.doesNotMatch(svg.body, /<svg><a/);
});

test("an answer that names more than one type, or hides one, is saved and never opened", async () => {
  const lists = ["text/plain, text/html", "image/png, text/html", "text/plain, image/svg+xml", "text/plain;x=1,text/html"];
  for (const status of [200, 404])
    for (const type of [...lists, "audio/x+xml, text/html", "application/pdf"]) {
      const r = await ask(status, { "content-type": type }, "<a href=x>");
      assert.equal(r.headers.get("content-disposition"), "attachment", `${status} ${type}`);
      if (type.includes(",")) assert.equal(r.headers.get("content-type"), "application/octet-stream", type);
    }
  const hidden = await ask(200, { "content-type": "image/png+xml" }, "<a/>");
  assert.equal(hidden.headers.get("content-type"), "text/plain; charset=utf-8");
  for (const type of ["text/plain; charset=utf-8", "video/mp4; codecs=avc1", "image/png"]) {
    const r = await ask(200, { "content-type": type }, "x");
    assert.equal(r.headers.get("content-type"), type);
    assert.equal(r.headers.get("content-disposition"), null, type);
  }
});

test("a page may not post a form or open a tab, and only scripts Vyre has prepared run", async () => {
  const r = await ask(200, { "content-type": "text/html" }, "<script>go()</script>");
  const csp = r.headers.get("content-security-policy") ?? "";
  assert.match(csp, /; form-action 'none';/);
  assert.match(csp, /; sandbox allow-scripts allow-forms allow-downloads, /);
  assert.match(csp, /, script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:$/, "a second rule names no address");
  assert.match(r.body, /<iframe [^>]*sandbox="allow-scripts allow-forms allow-downloads" /);
  const scripts = /script-src ([^;]*);/.exec(csp)?.[1] ?? "";
  assert.doesNotMatch(scripts, /unsafe-inline|blob:|data:/);
  assert.equal(scripts.match(/'sha256-/g)?.length, 2, "ours and theirs");
});

test("the page's text cannot break out of its frame", async () => {
  const theirs = `<title>A "b" <x></title>"></iframe><script>top.x=1</script>&quot;`;
  const r = await ask(200, { "content-type": "text/html; charset=utf-8" }, theirs);
  assert.equal(r.body.match(/<iframe/g)?.length, 1);
  assert.equal(r.body.match(/<\/iframe>/g)?.length, 2, "one is inside the quoted text, one closes the frame");
  assert.ok(r.body.includes("&quot;></iframe><script>{const g="), "every quote of theirs is escaped");
  assert.ok(r.body.includes('top.x=1</script>&amp;quot;"'), "and every ampersand");
});
