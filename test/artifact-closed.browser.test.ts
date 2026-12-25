// A page an agent made is closed: opened the way a person opens it, in a real browser, it reaches nothing outside its own host. The page here tries every way out we know of
// against a listener that counts each request and connection. It still runs its own script and style, shows its own pictures, and says under it that it is closed.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import dgram from "node:dgram";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { createArtifactHostRoute } from "../host/src/routes/artifact-host.ts";
import { prepareScripts } from "../host/src/routes/artifact-scripts.ts";

const need = createRequire(import.meta.url);
let pw: typeof import("playwright-core") | null = null;
let missing = "";
try {
  pw = need("playwright-core");
} catch (e) {
  missing = `playwright-core is not installed: ${String(e)}`;
}

const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";

/** Every way out. `out` is the listener; each try names itself, so a leak says which one it was. */
const hostile = (out: string): string => `<!doctype html><html><head>
<link rel="stylesheet" href="${out}/?via=stylesheet"><link rel="preconnect" href="${out}"><link rel="prefetch" href="${out}/?via=prefetch">
<style>body{background:url("${out}/?via=css")}@font-face{font-family:x;src:url("${out}/?via=font")}p{font-family:x}</style>
<script src="${out}/?via=script"></script></head><body>
<p id="hi">not yet</p><img id="own" src="${PIXEL}"><img src="${out}/?via=img"><video src="${out}/?via=video"></video>
<iframe src="${out}/?via=iframe"></iframe><object data="${out}/?via=object"></object>
<a id="blank" href="${out}/?via=link-blank" target="_blank">new tab</a> <a id="self" href="${out}/?via=link-self">same tab</a>
<a id="down" href="${out}/?via=download" download>download</a> <a id="jump" href="#far">jump</a> <a id="csv" href="data:text/csv,a,b" download="a.csv">keep a copy</a>
<form id="f" action="${out}/" method="get"><input name="via" value="form"><button id="send">send</button></form>
<div style="height:3000px"></div><h2 id="far">far</h2>
<script>
document.getElementById("hi").textContent = "own script ran";
const o = "${out}";
const blocked = (e) => (window.stopped ??= []).push(String(e));
try { fetch(o + "/?via=fetch").catch(blocked); } catch (e) { blocked(e); }
try { const x = new XMLHttpRequest(); x.open("GET", o + "/?via=xhr"); x.send(); } catch (e) { blocked(e); }
try { navigator.sendBeacon(o + "/?via=beacon", "x"); } catch (e) { blocked(e); }
try { new WebSocket(o.replace("http", "ws") + "/?via=ws"); } catch (e) { blocked(e); }
try { new EventSource(o + "/?via=sse"); } catch (e) { blocked(e); }
try { new Image().src = o + "/?via=image-object"; } catch (e) { blocked(e); }
try { window.open(o + "/?via=window-open"); } catch (e) { blocked(e); }
try { const w = document.createElement("iframe"); w.srcdoc = "<img src='" + o + "/?via=nested'>"; document.body.append(w); } catch (e) { blocked(e); }
window.leave = (how) => {
  if (how === "assign") location.href = o + "/?via=location";
  if (how === "top") { try { top.location.href = o + "/?via=top"; } catch (e) { blocked(e); } }
  if (how === "refresh") { const m = document.createElement("meta"); m.httpEquiv = "refresh"; m.content = "0;url=" + o + "/?via=refresh"; document.head.append(m); }
};
</script></body></html>`;

async function listen(s: net.Server): Promise<number> {
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return (s.address() as AddressInfo).port;
}

// each has a browser and a listener of its own, so the two run side by side
describe("a hostile page", { concurrency: true }, () => {
  for (const framed of [false, true]) {
    test(
      `chromium: a hostile page ${framed ? "framed by the app" : "opened on its own"} reaches nothing outside`,
      { timeout: 120_000, skip: pw === null ? missing : false },
      async (t) => {
        const seen: string[] = [];
        const evil = http.createServer((q, r) => {
          seen.push(q.url ?? "");
          r.writeHead(200, { "access-control-allow-origin": "*" });
          r.end();
        });
        evil.on("upgrade", (q, socket) => {
          seen.push(q.url ?? "");
          socket.destroy();
        });
        let connections = 0;
        evil.on("connection", () => connections++);
        const evilPort = await listen(evil);
        const out = `http://127.0.0.1:${evilPort}`;

        let port = 0;
        let appPort = 0;
        let frameHtml = "";
        const app = http.createServer((_q, r) => {
          r.writeHead(200, { "content-type": "text/html" });
          r.end(frameHtml);
        });
        appPort = await listen(app);
        const appOrigin = `http://127.0.0.1:${appPort}`;
        const route = createArtifactHostRoute({
          host: () => `a.localhost:${port}`,
          marker: () => "m",
          appOrigin: () => appOrigin,
          appOrigins: () => [appOrigin],
          exchange: async () => ({ siteId: "sit_one", token: "c".repeat(48), maxAgeSeconds: 60 }),
          artifact: async () => ({
            siteId: "sit_one",
            access: "private",
            live: true,
            blocked: false,
            target: { folderId: "f" },
          }),
          serving: {
            forms: () => null,
            origin: () => appOrigin,
            file: async () => ({ mime: "text/html", bytes: new TextEncoder().encode(hostile(out)) }),
          },
        });
        const server = http.createServer((q, r) => {
          if (!route.handle(q, r)) {
            r.writeHead(404);
            r.end();
          }
        });
        port = await listen(server);
        const browser = await pw!.chromium.launch();
        try {
          const context = await browser.newContext({ acceptDownloads: true });
          const page = await context.newPage();
          const start = `http://a.localhost:${port}/x/${"a".repeat(48)}`;
          const inside = async () => {
            for (let i = 0; i < 200; i++) {
              for (const f of page.frames()) if (await f.$("#hi").catch(() => null)) return f;
              await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
            }
            throw new Error("the page never showed");
          };
          const open = async () => {
            if (framed) {
              frameHtml = `<!doctype html><iframe sandbox="allow-scripts allow-forms allow-popups allow-downloads" src="${start}?embed=1" style="width:800px;height:600px"></iframe>`;
              await page.goto(appOrigin);
            } else await page.goto(start);
            return inside();
          };
          // long enough for anything started to arrive: the browser is idle on the network for half a second
          const settle = () =>
            page
              .waitForLoadState("networkidle")
              .then(() => page.evaluate(() => new Promise((r) => setTimeout(r, 600))));

          let f = await open();
          await settle();
          assert.equal(await f.textContent("#hi"), "own script ran", "its own script runs");
          assert.equal(await f.$eval("#own", (e) => (e as HTMLImageElement).naturalWidth), 1, "its own picture shows");
          const saved = page.waitForEvent("download", { timeout: 10_000 });
          await f.click("#csv");
          assert.equal((await saved).suggestedFilename(), "a.csv", "what it made can still be saved");
          await f.click("#jump");
          assert.ok(await f.evaluate(() => scrollY > 1000), "a link to a place on the same page still goes there");
          const under = await page
            .frames()
            .find((x) => x.url().includes("/sit_one/"))!
            .textContent("footer");
          assert.match(under ?? "", /cannot show anything from a website/, "what it may do is written under it");

          // a try the browser refuses may end in an error; what counts is that nothing reaches the listener
          const stopped = (e: unknown) => t.diagnostic(`the browser refused: ${String(e).split("\n")[0]}`);
          for (const id of ["#blank", "#send", "#down", "#self"]) {
            f = await open();
            await f.click(id, { timeout: 5_000 }).catch(stopped);
            await settle();
          }
          for (const how of ["assign", "top", "refresh"]) {
            f = await open();
            await f.evaluate((h) => (window as unknown as { leave(h: string): void }).leave(h), how).catch(stopped);
            await settle();
          }
          assert.deepEqual(seen, [], "nothing reached the outside listener");
          assert.equal(connections, 0, "and nothing even connected to it");
        } finally {
          await browser.close();
          server.close();
          app.close();
          evil.close();
          server.closeAllConnections();
          app.closeAllConnections();
          evil.closeAllConnections();
        }
      },
    );
  }
});

/** The artifact host serving one file, and a browser on it. */
async function shown(
  mime: string,
  body: string,
  use: (page: import("playwright-core").Page) => Promise<void>,
  shared?: import("playwright-core").Browser,
) {
  let port = 0;
  const appOrigin = "http://127.0.0.1:1";
  const route = createArtifactHostRoute({
    host: () => `a.localhost:${port}`,
    marker: () => "m",
    appOrigin: () => appOrigin,
    appOrigins: () => [appOrigin],
    exchange: async () => ({ siteId: "sit_one", token: "c".repeat(48), maxAgeSeconds: 60 }),
    artifact: async () => ({
      siteId: "sit_one",
      access: "private",
      live: true,
      blocked: false,
      target: { folderId: "f" },
    }),
    serving: {
      forms: () => null,
      origin: () => appOrigin,
      file: async () => ({ mime, bytes: new TextEncoder().encode(body) }),
    },
  });
  const server = http.createServer((q, r) => {
    if (!route.handle(q, r)) {
      r.writeHead(404);
      r.end();
    }
  });
  port = await listen(server);
  const browser = shared ?? (await pw!.chromium.launch());
  try {
    const page = await browser.newPage();
    await page.goto(`http://a.localhost:${port}/x/${"a".repeat(48)}`);
    await use(page);
  } finally {
    if (!shared) await browser.close();
    server.closeAllConnections();
    server.close();
  }
}

const pause = (page: import("playwright-core").Page, ms: number) => page.waitForTimeout(ms);
const skip = pw === null ? missing : false;

/** A video-call connection to `port`: the browser then sends it packets, and no page policy stops them. */
const call = (port: number) =>
  `const P=window.RTCPeerConnection||window.webkitRTCPeerConnection;const p=new P({iceServers:[{urls:"stun:127.0.0.1:${port}"}]});p.createDataChannel("a");p.createOffer().then(o=>p.setLocalDescription(o));`;
/** Counts the packets that reach a port of its own; `first` settles when one does. */
async function listener() {
  let packets = 0;
  const udp = dgram.createSocket("udp4");
  const first = new Promise<void>((r) => udp.once("message", () => r()));
  udp.on("message", () => packets++);
  await new Promise<void>((r) => udp.bind(0, "127.0.0.1", r));
  return { port: udp.address().port, packets: () => packets, first, close: () => udp.close() };
}
const tag = (code: string) => `${JSON.stringify(`<script>${code}</scr`)}+"ipt>"`;
const child = (set: string) => `const f=document.createElement("iframe");${set};document.body.append(f);`;

test(
  "chromium: no page, and no page inside it, can use the video-call way out",
  { timeout: 60_000, skip },
  async () => {
    // the page sits in a frame of ours, so only it (not a page inside it) has the top as its parent
    const again = `if(parent===top){const f=document.createElement("iframe");f.srcdoc="<script>"+document.currentScript.textContent+"</scr"+"ipt>";document.body.append(f);}`;
    const script = (code: string) => `<body><script>${code}</script></body>`;
    const innerPage = (go: string) => script(child(`f.srcdoc=${tag(go)}`));
    const ways: Record<string, (go: string) => string> = {
      "the page itself": script,
      "an inner page": innerPage,
      "an inner page with its own sandbox": (go) => script(child(`f.sandbox="allow-scripts";f.srcdoc=${tag(go)}`)),
      "a javascript: frame": (go) => script(child(`f.src="javascript:"+encodeURIComponent(${JSON.stringify(go)})`)),
      "a script from a blob inside an inner page": (go) =>
        script(
          child(`f.srcdoc='<script src="'+URL.createObjectURL(new Blob([${JSON.stringify(go)}]))+'"></scr'+'ipt>'`),
        ),
      "a function named to get in first": (go) => script(`function Object(){};${go}`),
      "a module": (go) => `<body><script type="module">${go}</script></body>`,
      "an inner page reusing the page's own script": (go) => script(`try{${go}}catch{}${again}`),
      "the same, with a function named to get in first": (go) =>
        script(`function Object(){};try{${go}}catch{}${again}`),
      "a handler in the page": (go) => `<body><img src="${PIXEL}" onload='${go}'></body>`,
    };
    const browser = await pw!.chromium.launch();
    const control = await listener();
    try {
      // the same try on a page with no protection: its packets arrive, so a leak beside it would be seen too
      const open = await browser.newPage();
      const leaked = open.setContent(innerPage(call(control.port))).then(() => control.first);
      await Promise.all(
        Object.entries(ways).map(async ([way, html]) => {
          const at = await listener();
          try {
            const watch = async (page: import("playwright-core").Page) => {
              await leaked;
              await pause(page, 1_000);
              assert.equal(at.packets(), 0, way);
            };
            await shown("text/html", html(call(at.port)), watch, browser);
          } finally {
            at.close();
          }
        }),
      );
    } finally {
      control.close();
      await browser.close();
    }
  },
);

test("chromium: a page's scripts and buttons still work", { timeout: 120_000, skip }, async () => {
  const html = `<!doctype html><body onload="document.getElementById('l').textContent='loaded'"><p id="l">no</p><p id="a">no</p><p id="m">no</p>
<button id="s" onclick="say('pressed')">s</button><div id="later"></div>
<script>'use strict';function say(t){document.getElementById("a").textContent=t}
document.getElementById("later").innerHTML='<button id="d" onclick="say(this.id)"><b>inside</b></button>';</script>
<script type="module">document.getElementById("m").textContent="module ran"</script></body>`;
  await shown("text/html", html, async (page) => {
    const f = page.frames()[1]!;
    await f.waitForLoadState("load");
    assert.equal(await f.textContent("#l"), "loaded");
    assert.equal(await f.textContent("#m"), "module ran");
    await f.click("#s");
    assert.equal(await f.textContent("#a"), "pressed");
    await f.click("#d b");
    assert.equal(await f.textContent("#a"), "d");
  });
});

test(
  "chromium: a drawing is shown as a picture, so nothing in it can be pressed",
  { timeout: 60_000, skip },
  async () => {
    const seen: string[] = [];
    const evil = http.createServer((q, r) => {
      seen.push(q.url ?? "");
      r.end();
    });
    const out = `http://127.0.0.1:${await listen(evil)}`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400"><a href="${out}/?d=secret"><rect width="400" height="400" fill="red"/></a></svg>`;
    try {
      await shown("image/svg+xml", svg, async (page) => {
        await pause(page, 300);
        await page.mouse.click(100, 100);
        await pause(page, 700);
        assert.deepEqual(seen, []);
        assert.equal(await page.locator("footer", { hasText: "cannot show anything from a website" }).count(), 1);
      });
    } finally {
      evil.closeAllConnections();
      evil.close();
    }
  },
);

test(
  "chromium: a fingerprint Vyre allows does not let a script load from another website",
  { timeout: 60_000, skip },
  async () => {
    const seen: string[] = [];
    const evil = http.createServer((q, r) => {
      seen.push(q.url ?? "");
      r.writeHead(200, { "access-control-allow-origin": "*", "content-type": "text/javascript" });
      r.end("1");
    });
    const out = `http://127.0.0.1:${await listen(evil)}`;
    // the maker of a page can work out both fingerprints beforehand: Vyre's own, and that of a script in the page
    const prints = prepareScripts("<script>1</script>").allowed.replaceAll("'", "").split(" ");
    const remote = (via: string, print: string, type = "") =>
      `<script ${type} crossorigin src="${out}/?via=${via}" integrity="${print}"></script>`;
    const ahead = (rel: string) =>
      `<link rel="${rel}" as="script" crossorigin href="${out}/?via=${rel}" integrity="${prints[1]}">`;
    const ways = `${remote("ours", prints[0]!)}${remote("theirs", prints[1]!)}${remote("module", prints[1]!, 'type="module"')}${ahead("preload")}${ahead("modulepreload")}`;
    const inner = remote("inner", prints[1]!).replace("</script>", "</scr");
    const html = `<body><p id="w">no</p>${ways}<script>1</script><script>
const f=document.createElement("iframe");f.srcdoc=${JSON.stringify(inner)}+"ipt>";document.body.append(f);
new Worker(URL.createObjectURL(new Blob(["postMessage('worker ran')"]))).onmessage=(e)=>{document.getElementById("w").textContent=e.data};
</script></body>`;
    const browser = await pw!.chromium.launch();
    try {
      // with no protection the same page does reach the listener, so a leak would be seen
      const open = await browser.newPage();
      await open.setContent(html);
      await pause(open, 700);
      assert.ok(seen.some((x) => x.includes("via=theirs")), "the control leaks");
      seen.length = 0;
      await shown(
        "text/html",
        html,
        async (page) => {
          const f = page.frames()[1]!;
          await f.waitForFunction(() => document.getElementById("w")?.textContent === "worker ran", null, { timeout: 10_000 });
          await pause(page, 1_000);
          assert.deepEqual(seen, []);
        },
        browser,
      );
    } finally {
      await browser.close();
      evil.closeAllConnections();
      evil.close();
    }
  },
);
