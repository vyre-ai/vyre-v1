// A Vyre that runs only on one computer, and the way a phone reaches it from anywhere: the real relay Worker (relay/worker, on the fake Workers runtime) behind a real port, and a real daemon that claims an
// address there by itself. For the iPhone app in the simulator (apps/iphone/VyreUITests/PhoneLineLiveTests.swift).
//   node test/phone-line-world.ts <data dir> <port>
// The app takes plain http for localhost only, so the one port stands for both hosts: relay.vyre.run, and the name the computer got. What is not covered here is TLS and Cloudflare itself.
// Orders are POSTs to /_test/<order>, answered in JSON: code, type, say, stop, start, sleep, wake, seen.
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import readline from "node:readline";
import { makePhoneAddress } from "../apps/app/src/onboarding/phone-address.ts";
import { scanLink } from "../apps/app/src/places/settings/add-phone-flow.ts";
import worker, * as W from "../relay/worker/index.js";
import { createRuntime } from "../relay/worker/fake-cf.js";
import { FrameParser, encodeFrame, upgradeHead } from "../relay/node/ws.js";

const [dir = "", portText = "8791"] = process.argv.slice(2);
const port = Number(portText);
fs.mkdirSync(dir, { recursive: true });

// ---- the relay

const rt = createRuntime({
  worker,
  Class: W.RouteRelay,
  classes: { TICKETS: W.PairTicket, CODES: W.CodeSlot, SIGNIN: W.SigninSlot, HOSTS: W.HostSlot },
  env: {
    DOH_FETCH: async () => new Response(JSON.stringify({ Status: 0 })),
    ORIGIN_FETCH: async () => new Response("origin", { status: 200 }),
    NAMES_FETCH: async () => new Response(JSON.stringify({ data: { status: "ok" } })),
    RELAY_PUBLIC_URL: `ws://localhost:${port}`,
  },
} as never);
let name = "";
/** Everything a phone or the computer sent to the relay, and the relay to them, that is not sealed; and whether any of these words went by. */
const seen = { words: new Set<string>(), found: [] as string[], asked: [] as string[], lines: 0, bytes: 0 };
const look = (b: Uint8Array | string, where: string): void => {
  const text = Buffer.from(b as Uint8Array).toString("latin1");
  seen.bytes += text.length;
  for (const w of seen.words) if (text.includes(Buffer.from(w).toString("latin1"))) seen.found.push(`${where}: ${w}`);
};

const relay = http.createServer((req, res) => {
  void (async () => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c as Buffer);
    const body = Buffer.concat(parts);
    if (req.url!.startsWith("/_test/")) {
      try {
        const out = await order(req.url!.slice(7), body.length ? (JSON.parse(body.toString()) as Record<string, string>) : {});
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out ?? {}));
      } catch (e) {
        res.writeHead(500).end(String(e));
      }
      return;
    }
    seen.asked.push(`${req.method} ${req.url}${req.headers.authorization ? " with a sign-in" : ""}`);
    look(body, "open request");
    look(JSON.stringify(req.headers) + req.url, "open head");
    const answer = (await rt.fetch(`https://${name}.vyre.run${req.url}`)) as Response;
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    res.end(Buffer.from(await answer.arrayBuffer()));
  })().catch(() => res.destroy());
});
relay.on("upgrade", (req, socket) => {
  seen.lines++;
  const inner = new rt.WebSocket(`wss://relay.vyre.run${req.url}`) as unknown as WebSocket;
  socket.write(upgradeHead(String(req.headers["sec-websocket-key"])));
  const parser = new FrameParser();
  const early: Array<string | Uint8Array> = [];
  socket.on("error", () => {});
  const shut = (code: number, reason: string): void => {
    const b = Buffer.alloc(2 + Buffer.byteLength(reason));
    b.writeUInt16BE(code >= 1000 && code !== 1005 && code !== 1006 ? code : 1000, 0);
    b.write(reason, 2);
    if (!socket.destroyed) socket.write(encodeFrame(b, 8));
    socket.end();
  };
  inner.onopen = () => {
    for (const m of early.splice(0)) inner.send(m as string);
  };
  inner.onmessage = (e) => {
    const text = typeof e.data === "string";
    const b = text ? Buffer.from(e.data as string) : Buffer.from(e.data as ArrayBuffer);
    look(b, `down ${req.url!.split("?")[0]}`);
    if (!socket.destroyed) socket.write(encodeFrame(b, text ? 1 : 2));
  };
  inner.onclose = (e) => shut(e.code, e.reason);
  socket.on("data", (chunk: Buffer) => {
    for (const f of parser.push(chunk) as Array<{ control?: string; message?: Buffer; opcode?: number; payload?: Buffer }>) {
      if (f.control === "close") inner.close(1000);
      else if (f.control === "ping") socket.write(encodeFrame(f.payload ?? Buffer.alloc(0), 10));
      else if (f.message !== undefined) {
        look(f.message, `up ${req.url!.split("?")[0]}`);
        const m = f.opcode === 1 ? f.message.toString() : new Uint8Array(f.message);
        if (inner.readyState === 1) inner.send(m as string);
        else early.push(m);
      }
    }
  });
  // a program that ended closes its sockets, as here; one that only stopped running says nothing at all
  socket.on("end", () => socket.end());
  socket.on("close", () => inner.close(1000));
});

// ---- the computer

let computer: ChildProcess | null = null;
let waiting: Array<(v: Record<string, unknown>) => void> = [];
async function start(): Promise<Record<string, unknown>> {
  const p = spawn(process.execPath, ["test/iphone-kit-server.ts", dir, "0", `ws://127.0.0.1:${port}`], { stdio: ["pipe", "pipe", "inherit"] });
  computer = p;
  waiting = [];
  readline.createInterface({ input: p.stdout! }).on("line", (l) => {
    if (l.startsWith("{")) waiting.shift()?.(JSON.parse(l) as Record<string, unknown>);
  });
  return new Promise((r) => waiting.push(r));
}
async function tell<T>(o: unknown): Promise<T> {
  const answer = new Promise<Record<string, unknown>>((r) => waiting.push(r));
  computer!.stdin!.write(`${JSON.stringify(o)}\n`);
  const a = await answer;
  if (a["error"]) throw new Error(String(a["error"]));
  return a["ok"] as T;
}
const call = <T>(cap: string, input: unknown): Promise<T> => tell<T>({ do: "call", cap, input });

let ready: { ready?: { url: string; threadId: string; username: string; password: string } } = {};
let made = 0;
async function order(what: string, o: Record<string, string>): Promise<unknown> {
  if (what === "code") {
    // the window's own way: makePhoneAddress, a code, and the text of the picture
    const address = await makePhoneAddress(call, { now: Date.now, wait: (ms) => new Promise((r) => setTimeout(r, ms)), open: () => true });
    if (typeof address === "string") throw new Error(address);
    name = new URL(address.url).hostname.split(".")[0]!;
    const code = await call<{ scanId: string; secret: string }>("identity.scan_start", { idempotencyKey: `s${++made}-${Date.now()}` });
    seen.words.add(code.secret);
    return { id: code.scanId, text: scanLink(`http://localhost:${port}`, code.secret, address.boxKey), real: address.url };
  }
  if (what === "type") return call("identity.scan_approve", { scanId: o["id"], number: o["number"], idempotencyKey: `t${++made}-${Date.now()}` });
  if (what === "say") return tell({ do: "script", answer: { text: o["text"] } });
  // from the computer itself, for the phone to see arrive
  if (what === "write") return call("chat.post", { threadId: ready.ready!.threadId, body: o["text"], idempotencyKey: `w${++made}-${Date.now()}` });
  if (what === "stop") return void computer!.kill("SIGKILL");
  if (what === "start") return void (ready = (await start()) as never);
  // a closed lid: nothing runs, and nobody is told
  if (what === "sleep") return void computer!.kill("SIGSTOP");
  if (what === "wake") return void computer!.kill("SIGCONT");
  if (what === "watch") return void seen.words.add(o["text"]!);
  if (what === "seen") return { ...seen, words: seen.words.size };
  throw new Error(`no order ${what}`);
}

relay.listen(port, "127.0.0.1", () => {
  void (async () => {
    ready = (await start()) as never;
    const at = ready.ready!;
    if (!fs.existsSync(path.join(dir, "world.json"))) {
      const { roots } = await call<{ roots: Array<{ key: string; folderId?: string }> }>("files.tree", {});
      const parentId = roots.find((r) => r.key === "personal")?.folderId;
      const home = await call<{ folder: { folderId: string } }>("files.folder.create", { parentId, name: "Trip", idempotencyKey: `f-${Date.now()}` });
      const file = await call<{ file: { fileId: string } }>("files.create", { folderId: home.folder.folderId, name: "Packing list.md", content: { text: "# Packing list\n\nTwo warm jackets and a lantern\n" }, idempotencyKey: "g" });
      await call("chat.post", { threadId: at.threadId, body: "This is the list for the trip", attachments: [file.file.fileId], idempotencyKey: "h" });
      fs.writeFileSync(path.join(dir, "world.json"), "{}");
    }
    for (const w of ["This is the list for the trip", "warm jackets"]) seen.words.add(w);
    console.log(JSON.stringify({ world: { port, user: at.username, computer: at.url } }));
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
});
process.on("SIGTERM", () => {
  computer?.kill("SIGKILL");
  process.exit(0);
});
