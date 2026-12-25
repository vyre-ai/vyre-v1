// What a visit will load next is told in the page (app-hints.ts): the names the export's own scripts hold are read and put in the page, and each visit asks at once for the files of its own first screen.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { PLACE_CHUNKS, hintsFor, injectHints, listsIn } from "./app-hints.ts";
import { createAppFilesRoute } from "./app-files.ts";

const H = "0123456789abcdef0123456789abcdef";
const u = (name: string, h = H): string => `/_expo/static/js/web/${name}-${h}.js`;
const sh = (n: number): string => `/_expo/static/js/web/__shared-${String(n).padStart(16, "0")}-${H}.js`;
const list = (...urls: string[]): string => urls.map((x) => JSON.stringify(x)).join(",");

function exportDir(withLists = true): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-hints-"));
  const web = path.join(dir, "_expo/static/js/web");
  fs.mkdirSync(web, { recursive: true });
  fs.writeFileSync(path.join(web, `__expo-metro-runtime-${H}.js`), "runtime();");
  const entry = withLists
    ? `a=_r(d[1])(d[2],{"7":[${list(u("home"), u("first"))}]});b=lazy(()=>_r(d[3])(d[4],{"9":[${list(u("chats"), u("old"), u("home"))}]}));c=[${list(u("door"), u("first"))}]`
    : "nothing();";
  fs.writeFileSync(path.join(web, `index-${H}.js`), entry);
  fs.writeFileSync(path.join(web, `home-${H}.js`), `r=[${list(u("home"), u("first"))}]`);
  // the list of the pages of 2.0 is in here
  fs.writeFileSync(path.join(web, `first-${H}.js`), `p=[${list(u("computer"), u("home"))}];q=[${list(u("phone"), u("talk"))}];r=[${list(u("page-room"), u("pages"), sh(3))}];s=[${list(u("page-welcome"))}]`);
  fs.writeFileSync(
    path.join(dir, "index.html"),
    `<!DOCTYPE html><html><head><meta charSet="utf-8"/><link rel="preload" href="/_expo/static/js/web/index-${H}.js" as="script"/><link rel="stylesheet" href="/_expo/static/css/app-${H}.css"/></head><body><script defer="" src="/_expo/static/js/web/__expo-metro-runtime-${H}.js"></script><script defer="" src="/_expo/static/js/web/index-${H}.js"></script></body></html>`,
  );
  return dir;
}

/** What a browser would be told to fetch: the page's own script, run with what that browser holds. */
function told(address: string, o: { session?: boolean; phone?: boolean; kept?: string; ui?: string; hasAgent?: boolean } = {}): { now: string[]; later: string[] } {
  const dir = exportDir();
  const out = injectHints(fs.readFileSync(path.join(dir, "index.html"), "utf8"), dir);
  const json = /id="vyre-hints" type="application\/json">(.*?)<\/script>/.exec(out)![1]!;
  const script = /<\/script><script>(\(function\(\).*?)<\/script>/s.exec(out)![1]!;
  const links: { rel: string; href: string }[] = [];
  const at = new URL(address, "https://space.example");
  const loaded: (() => void)[] = [];
  const store = (kv: Record<string, string>) => ({ getItem: (k: string) => kv[k] ?? null });
  const env = {
    document: {
      getElementById: () => ({ textContent: json }),
      createElement: () => ({ setAttribute: () => undefined }),
      head: { appendChild: (e: { rel: string; href: string }) => links.push(e) },
    },
    location: at,
    localStorage: store({
      ...(o.session ? { "vyre.session.v1": JSON.stringify({ sessions: { [at.origin]: {} } }) } : {}),
      ...(o.hasAgent ? { "vyre.has-agent": "1" } : {}),
      ...(o.ui ? { "vyre.ui.v1": JSON.stringify({ lastPlace: o.ui }) } : {}),
    }),
    sessionStorage: store(o.kept ? { "vyre.old": o.kept } : {}),
    matchMedia: () => ({ matches: o.phone === true }),
    addEventListener: (_: string, f: () => void) => loaded.push(f),
    window: { requestIdleCallback: (f: () => void) => f() },
  };
  new Function(...Object.keys(env), script)(...Object.values(env));
  for (const f of loaded) f();
  const names = (rel: string): string[] => links.filter((l) => l.rel === rel).map((l) => /([^/]+)-[0-9a-f]{32}\.js$/.exec(l.href)![1]!);
  return { now: names("preload"), later: names("prefetch") };
}

test("the lists of files a file needs are read from its code, by the name of the file that heads each", () => {
  const got = listsIn(`x=[${list(u("home"), sh(1))}];y=[${list(u("chats"), sh(2), sh(3))}]`);
  assert.deepEqual(got.get("home"), [u("home"), sh(1)]);
  assert.deepEqual(got.get("chats"), [u("chats"), sh(2), sh(3)]);
  assert.equal(listsIn("no lists here").size, 0);
});

test("the files of each visit are found, following the first screen's own files one step", () => {
  const h = hintsFor(exportDir(), [`/_expo/static/js/web/index-${H}.js`])!;
  assert.deepEqual(h.visits.door, [u("first"), u("door")]);
  assert.deepEqual(h.visits.computer, [u("first"), u("home"), u("computer")]);
  assert.deepEqual(h.visits.phone, [u("first"), u("home"), u("talk"), u("phone")]);
  assert.deepEqual(h.places["chat"], [u("first"), u("home"), u("chats"), u("old")]);
  assert.equal(h.places["vault"], undefined, "a place with no list gets none");
  assert.ok(Object.values(PLACE_CHUNKS).includes("chats"));
});

test("each visit asks for its own first screen at once and for nothing of the old screens", () => {
  // the plain address opened Vyre 2.0 while the page still fetched the old Chats, 114 files nobody saw
  for (const at of ["/", "/v2", "/chat", "/v2/w/files", "/settings"]) assert.deepEqual(told(at, { session: true, hasAgent: true, ui: "chat" }).now, ["first", "home", "computer"], at);
  assert.deepEqual(told("/", { session: true, hasAgent: true }).later, ["pages", "talk", "page-room"], "what is opened next comes after the first screen");
  assert.deepEqual(told("/", { session: true, hasAgent: true, phone: true }).now, ["first", "home", "talk", "phone"]);
  assert.deepEqual(told("/v2/c/thr_1", { session: true, hasAgent: true }).now, ["first", "home", "computer", "pages", "talk", "page-room"], "an address of a chat needs the chat at once");
  assert.deepEqual(told("/"), { now: ["first", "door"], later: ["home", "computer"] });
  assert.deepEqual(told("/v2/claim/abc").now, ["first", "door", "page-welcome", "pages"]);
});

test("somebody signed in who has not been seen with an agent here may be shown the welcome, so its file is asked for with the rest", () => {
  assert.deepEqual(told("/", { session: true, phone: true }).now, ["first", "home", "talk", "phone", "door", "page-welcome", "pages"]);
  assert.deepEqual(told("/", { session: true }).now, ["first", "home", "computer", "door", "page-welcome", "pages"]);
  assert.deepEqual(told("/", { session: true, phone: true, hasAgent: true }).now, ["first", "home", "talk", "phone"], "once seen, it is not fetched for nothing");
});

test("a tab that is kept on the old screens gets their files", () => {
  for (const [at, o] of [["/chat?old", {}], ["/chat", { kept: "1" }], ["/chat", { kept: "page" }]] as const)
    assert.deepEqual(told(at, { session: true, ...o }).now, ["first", "home", "chats", "old"], at);
  assert.deepEqual(told("/", { session: true, hasAgent: true, kept: "page" }).now, ["first", "home", "computer"], "the plain address leaves the old page");
});

test("a page gets its hints before the stylesheet, which would hold their script back; a page whose scripts name no such files is sent as it is", () => {
  const dir = exportDir();
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const out = injectHints(html, dir);
  const at = (s: string): number => out.indexOf(s);
  assert.ok(at('rel="preload"') > 0 && at('rel="preload"') < at('id="vyre-hints"'), "the entry is asked for first");
  assert.ok(at('id="vyre-hints"') < at('rel="stylesheet"'));
  assert.equal(injectHints(html, exportDir(false)), html, "no such files, no change");
  assert.equal(injectHints("<html><head></head></html>", dir), "<html><head></head></html>", "a page with no scripts is left alone");
});

test("the server sends the page with its hints, compressed and with an ETag that changes with them, and answers 304", async () => {
  const dir = exportDir();
  const route = createAppFilesRoute({ dir: () => dir });
  const server = http.createServer((req, res) => {
    if (!route.handle(req, res)) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    const plain = await fetch(`${origin}/`, { headers: { accept: "text/html", "accept-encoding": "identity" } });
    const body = await plain.text();
    assert.match(body, /id="vyre-hints"/);
    assert.equal(plain.headers.get("cache-control"), "no-cache");
    assert.equal(plain.headers.get("content-length"), String(Buffer.byteLength(body)));
    const br = await fetch(`${origin}/`, { headers: { accept: "text/html", "accept-encoding": "br" } });
    assert.equal(await br.text(), body, "compressed, the same page");
    assert.equal(br.headers.get("content-encoding"), "br");
    const etag = plain.headers.get("etag")!;
    const again = await fetch(`${origin}/`, { headers: { accept: "text/html", "if-none-match": etag } });
    assert.equal(again.status, 304);
    // another chunk list in the entry: another page, so another ETag
    fs.appendFileSync(path.join(dir, `_expo/static/js/web/index-${H}.js`), `;z=[${list(u("files"), sh(9))}]`);
    const moved = await fetch(`${origin}/`, { headers: { accept: "text/html", "accept-encoding": "identity" } });
    assert.match(await moved.text(), /files-/);
    assert.notEqual(moved.headers.get("etag"), etag);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
