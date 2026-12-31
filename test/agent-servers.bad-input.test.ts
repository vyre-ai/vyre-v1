// No single bad request or bad bytes may end a server process in an agent's computer or a Space browser (images/agent-computer/agentd, images/space-browser/browserd).
// Each server runs for real in a process of its own; the bad input is sent to it, and it must still answer afterwards. Their control lines: agent-control.bad-input.test.ts.
import test from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DEEP, ODD, freePort, get, raw, run, until } from "./fixtures/bad-input.ts";
import type { Running } from "./fixtures/bad-input.ts";

const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

interface Server extends Running {
  port: number;
  ticket: string;
  cdpTicket: string;
  /** Still the same process, still answering. */
  alive(): Promise<void>;
}
async function server(t: TestContext, kind: "stream" | "view" | "start" | "bridge"): Promise<Server> {
  const port = await freePort();
  const r = run(t, [at("./fixtures/agent-server-child.ts"), kind, String(port)]);
  let out = "";
  r.child.stdout!.on("data", (c: Buffer) => (out += c.toString("utf8")));
  const said = await until(async () => JSON.parse(out) as { ticket?: string; cdpTicket?: string; root?: string });
  if (said.root) t.after(() => rmSync(said.root!, { recursive: true, force: true }));
  await until(() => get(port, "/health"));
  return {
    ...r,
    port,
    ticket: said.ticket ?? "",
    cdpTicket: said.cdpTicket ?? "",
    async alive() {
      await new Promise((ok) => setTimeout(ok, 150)); // standard-ok: nothing may go wrong in this time, so there is nothing to wait for
      assert.equal(r.child.exitCode, null, `the server ended: ${r.log().slice(0, 1500)}`);
      await get(port, "/health");
    },
  };
}

const upgrade = (path: string): string =>
  `GET ${path} HTTP/1.1\r\nHost: a\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`;

/** Open a WebSocket, send these, and wait for as many answers or for the close. */
async function send(port: number, path: string, messages: string[], answers = 1): Promise<void> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
  await new Promise<void>((ok) => {
    let n = 0;
    ws.onclose = () => ok();
    ws.onerror = () => ok();
    ws.onmessage = (e: { data: unknown }) => {
      if (typeof e.data === "string" && !/"t":"(page|tabs)"/.test(e.data) && ++n >= answers) ok();
    };
    for (const m of messages) ws.send(m);
    setTimeout(ok, 1000).unref();
  });
  ws.close();
}

const BAD_TARGETS = ["//", "//[", "/\\", "*", "http://[", "/%", "/ws?t=%E0%A4%A"];

for (const kind of ["stream", "view", "start", "bridge"] as const) {
  test(`${kind}: request lines nobody can read leave it running`, async (t) => {
    const s = await server(t, kind);
    for (const target of BAD_TARGETS) {
      await raw(s.port, `GET ${target} HTTP/1.1\r\nHost: a\r\nConnection: close\r\ncookie: vyre_start=%\r\nauthorization: Bearer %\r\n\r\n`);
      await raw(s.port, upgrade(target).replace("Upgrade\r\n", "Upgrade, close\r\n"), "reset");
    }
    await raw(s.port, "\u0000\u0001 nonsense\r\n\r\n");
    await s.alive();
  });
}

for (const kind of ["stream", "view"] as const) {
  test(`${kind}: a caller with no ticket who resets the connection during an upgrade leaves it running`, async (t) => {
    const s = await server(t, kind);
    for (const path of ["/ws", "//", "/devtools/agent", "/ws?t=nope"]) for (let i = 0; i < 5; i++) await raw(s.port, upgrade(path), "reset");
    await s.alive();
  });

  const messages: Array<[string, string]> = [
    ["null", "null"],
    ["a ping whose number is nested too deep to write back", `{"t":"ping","seq":${DEEP}}`],
    ["a scroll by an odd object", `{"t":"scroll","dx":${ODD}}`],
    ["a key press whose number is nested too deep to write back", `{"t":"key","name":"a","down":true,"seq":${DEEP}}`],
    ["an input nobody knows, nested too deep", `{"t":"no","seq":${DEEP}}`],
  ];
  for (const [what, message] of messages) {
    test(`${kind}: a viewer who sends ${what} leaves it running`, async (t) => {
      const s = await server(t, kind);
      await send(s.port, `/ws?t=${s.ticket}`, [message]);
      await s.alive();
    });
  }
}

test("view: a viewer who says it saw an odd object leaves it running", async (t) => {
  const s = await server(t, "view");
  await send(s.port, `/ws?t=${s.ticket}`, [`{"t":"seen","n":${ODD}}`, '{"t":"ping","seq":1}']);
  await s.alive();
});

test("view: a phone that moves with an odd picture width leaves it running", async (t) => {
  const s = await server(t, "view");
  await send(s.port, `/ws?t=${s.ticket}`, ['{"t":"screen","width":390,"height":700,"seq":1}', `{"t":"move","x":1,"y":1,"w":${ODD},"seq":2}`], 2);
  await s.alive();
});

for (const [what, message] of [
  ["a command with an id nested too deep", `{"id":${DEEP},"method":"Page.enable"}`],
  ["a command with parameters nested too deep", `{"id":1,"method":"Page.enable","params":{"a":${DEEP}}}`],
] as const) {
  test(`view: an agent's DevTools line that sends ${what} leaves it running`, async (t) => {
    const s = await server(t, "view");
    await send(s.port, `/devtools/agent?t=${s.cdpTicket}`, [message]);
    await s.alive();
  });
}
