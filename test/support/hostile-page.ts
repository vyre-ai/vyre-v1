// A page that tries every way out we know of, for the tests that show a closed page reaches nothing, and the listener it tries to reach.
import http from "node:http";
import type net from "node:net";
import type { AddressInfo } from "node:net";

export const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==";

/** Every way out. `out` is the listener; each try names itself, so a leak says which one it was. */
export const hostile = (out: string): string => `<!doctype html><html><head>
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

export async function listen(s: net.Server): Promise<number> {
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return (s.address() as AddressInfo).port;
}

/** Somebody outside. Everything that arrives is written down, also a bare connection. */
export async function outside(): Promise<{ at: string; seen: string[]; connections(): number; close(): void }> {
  const seen: string[] = [];
  let connections = 0;
  const server = http.createServer((q, r) => {
    seen.push(q.url ?? "");
    r.writeHead(200, { "access-control-allow-origin": "*" });
    r.end();
  });
  server.on("upgrade", (q, socket) => {
    seen.push(q.url ?? "");
    socket.destroy();
  });
  server.on("connection", () => connections++);
  const port = await listen(server);
  return {
    at: `http://127.0.0.1:${port}`,
    seen,
    connections: () => connections,
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
