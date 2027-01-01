// A server runs a command on a person's own computer over the link that computer dials: the real stream, the real link and the real shell, joined by a socket. The computer is the second lock:
// only its own person, only once they allowed this Space, and nothing runs on when the link drops.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createComputeStream } from "../host/src/routes/compute-stream.ts";
import { createShellRelay } from "../host/src/routes/compute-shell.ts";
import { runDeviceLink } from "../host/src/compute/device-link.ts";
import { platformSocket } from "../host/src/compute/node.ts";
import { createComputerAccess } from "../host/src/compute/computer-access.ts";
import { createDeviceShell } from "../host/src/compute/device-shell.ts";
import { commandEnv, createTerminalHostSeam, machineShell } from "../host/src/seams/terminal-host.ts";
import { createLocalHost } from "../modules/terminal/impl.ts";
import { readFromComputer, writeToComputer } from "../modules/terminal/device-files.ts";

const until = async (f: () => boolean): Promise<void> => {
  for (let i = 0; i < 500 && !f(); i++) await new Promise((r) => setTimeout(r, 10));
  assert.ok(f(), "it happened in time");
};

async function rig(opts: { yes?: boolean } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-theirmac-"));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-theirdata-"));
  fs.mkdirSync(path.join(home, "Downloads"));
  fs.writeFileSync(path.join(home, "Downloads", "bank.csv"), "a,1\nb,2\n");
  const stream = createComputeStream({
    poll: async () => null,
    device: async (t) => (t === "vst_maya" ? { person: "usr_maya", device: "dev_mac", name: "Maya's Mac", sessionId: "s1" } : null),
    open: async () => null,
    maySee: async () => false,
    mayInput: async () => false,
    recheckMs: 600_000,
    secure: () => true,
  });
  const server = http.createServer((_q, r) => r.writeHead(404).end());
  server.on("upgrade", (req, socket, head) => stream.upgrade(req, socket, head));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const asked: string[] = [];
  const access = createComputerAccess({
    dataDir: data,
    ask: async (q) => {
      asked.push(q);
      return opts.yes !== false;
    },
  });
  const ac = new AbortController();
  const done = runDeviceLink({
    server: address,
    token: "vst_maya",
    dataDir: data,
    name: "Maya's Mac",
    engines: [],
    launcher: { spawn: async () => Promise.reject(new Error("no engine")) },
    shell: { run: machineShell(commandEnv({ ...process.env, HOME: home })), home, allowed: (p) => access.allowed(address, "Northwind", p) },
    socket: platformSocket,
    sleep: (ms, s) => new Promise((r) => (setTimeout(r, ms).unref(), s.addEventListener("abort", () => r(), { once: true }))),
    signal: ac.signal,
    log: () => undefined,
  });
  await until(() => stream.devices("usr_maya").some((l) => l.home === home));
  const seam = createTerminalHostSeam({
    roles: ["space"],
    team: true,
    readAs: async (_p, cap) => (cap === "engine.placement.decide" ? { placement: "space" } : null),
    computerOf: () => undefined,
    deviceOwner: () => null,
    links: {
      devices: (p) => stream.devices(p),
      shell: (n, s) => stream.shell(n, s),
      personOf: (d) => (d === "dev_mac" ? "usr_maya" : null),
    },
  });
  const host = createLocalHost(seam as never);
  const target = { host: "device" as const, deviceId: "dev_mac" };
  const open = (id: string) => host.open({ terminalId: id, target, name: "t", person: "usr_maya", cols: 80, rows: 24, folders: [] });
  return {
    home,
    stream,
    seam,
    host,
    asked,
    open,
    target,
    close: async () => {
      ac.abort();
      await done;
      stream.close();
      server.closeAllConnections();
      server.close();
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(data, { recursive: true, force: true });
    },
  };
}
const run = (h: Awaited<ReturnType<typeof rig>>, id: string, command: string, more: { cwd?: string } = {}) =>
  h.host.run(id, { command, env: {}, timeoutMs: 20_000, ...more });

test("a server's command runs in the person's home on their computer, asked once, and the answer comes back", async (t) => {
  const r = await rig();
  t.after(r.close);
  await r.open("trm_1");
  const a = await run(r, "trm_1", "pwd; cat Downloads/bank.csv");
  assert.equal(a.exitCode, 0, a.output);
  assert.match(a.output, /a,1\nb,2/);
  assert.ok(a.output.includes(path.basename(r.home)), a.output);
  const b = await run(r, "trm_1", "exit 3", { cwd: "~/Downloads" });
  assert.equal(b.exitCode, 3);
  assert.equal(r.asked.length, 1, "asked on the computer once, not for every command");
  assert.match(r.asked[0]!, /“Northwind”/);
});

test("a computer that was not allowed runs nothing and says where the question is", async (t) => {
  const r = await rig({ yes: false });
  t.after(r.close);
  await r.open("trm_1");
  const a = await run(r, "trm_1", "touch ran");
  assert.notEqual(a.exitCode, 0);
  assert.match(a.output, /has not allowed this workspace/);
  assert.equal(fs.existsSync(path.join(r.home, "ran")), false);
});

test("another person's command is refused by the server and by the computer", async (t) => {
  const r = await rig();
  t.after(r.close);
  await assert.rejects(
    r.stream.shell("device:dev_mac", { person: "usr_leo", command: "touch ran", cwd: r.home, env: {}, onData: () => undefined, signal: new AbortController().signal }),
    /^Error: That computer runs only its own person/,
  );
  assert.equal(r.seam.ownsDevice("usr_maya", "dev_mac"), "yes");
  assert.equal(r.seam.ownsDevice("usr_leo", "dev_mac"), "no");
  assert.equal(r.seam.ownsDevice("usr_maya"), "server", "the server's own terminal is as before");
  assert.equal(fs.existsSync(path.join(r.home, "ran")), false);
});

test("Stop ends the command on the computer, and a dropped link does too", async (t) => {
  const r = await rig();
  t.after(r.close);
  await r.open("trm_1");
  const stop = new AbortController();
  const going = r.host.run("trm_1", { command: "echo up; sleep 30; touch late", env: {}, timeoutMs: 20_000, signal: stop.signal });
  let screen = "";
  r.host.stream!("trm_1", (f) => (screen += f));
  await until(() => screen.includes("up"));
  stop.abort();
  assert.equal((await going).exitCode, 130);
  const second = r.host.run("trm_1", { command: "echo two; sleep 30; touch later", env: {}, timeoutMs: 20_000 });
  await until(() => screen.includes("two"));
  r.stream.endSessions({ person: "usr_maya" });
  const ended = await second;
  assert.notEqual(ended.exitCode, 0);
  assert.match(ended.output, /lost its connection/);
  assert.equal(fs.existsSync(path.join(r.home, "late")), false);
});

test("the server tells the terminal which computers the person has", async (t) => {
  const r = await rig();
  t.after(r.close);
  const p = await r.seam.place({ space: "spc_a", agentId: "agt_a", person: "usr_maya" });
  assert.deepEqual(p!.computers, [{ deviceId: "dev_mac", name: "Maya's Mac" }]);
  const other = await r.seam.place({ space: "spc_a", agentId: "agt_a", person: "usr_leo" });
  assert.deepEqual(other!.computers, []);
});

test("a file comes over the link and goes back byte for byte, whatever its name; nothing there is written over", async (t) => {
  const r = await rig();
  t.after(r.close);
  const m = r.host.machine!(r.target, "usr_maya")!;
  const go = new AbortController().signal;
  const bytes = Buffer.alloc(300_000, 0).map((_, i) => (i * 31) % 256);
  const named = "~/Downloads/it's $(touch pwned) .bin";
  const at = await writeToComputer(m, named, bytes, go);
  assert.equal(at, path.join(r.home, "Downloads", "it's $(touch pwned) .bin"));
  assert.ok(fs.readFileSync(at).equals(bytes));
  assert.ok((await readFromComputer(m, named, 1_000_000, go)).equals(bytes));
  await assert.rejects(writeToComputer(m, named, Buffer.from("other"), go), /already a file/);
  assert.ok(fs.readFileSync(at).equals(bytes));
  assert.deepEqual(fs.readdirSync(path.join(r.home, "Downloads")).sort(), ["bank.csv", "it's $(touch pwned) .bin"]);
  await assert.rejects(readFromComputer(m, named, 1000, go), /over 0 MB|most that can be brought/);
  await assert.rejects(readFromComputer(m, "Downloads/none", 1000, go), /no file at/);
  await assert.rejects(writeToComputer(m, "nowhere/x", bytes, go), /could not make a file/);
});

test("the computer itself refuses a command for anyone but the person its link is signed in as", async () => {
  const said: Record<string, unknown>[] = [];
  let ran = 0;
  const shell = createDeviceShell({
    person: () => "usr_maya",
    shell: { home: "/", allowed: async () => true, run: async () => ({ exitCode: ((ran += 1), 0) }) },
  });
  shell.frame({ t: "sh_run", id: "1", person: "usr_leo", command: "true" }, (m) => said.push(m));
  assert.deepEqual(said, [{ t: "sh_no", id: "1", reason: "This computer runs only its own person's commands." }]);
  assert.equal(ran, 0);
});

test("a command goes as the person asking: the server refuses one for a computer that is another's", async () => {
  const sent: string[] = [];
  const seam = createTerminalHostSeam({
    roles: ["space"],
    team: true,
    readAs: async () => null,
    computerOf: () => undefined,
    deviceOwner: () => null,
    links: {
      devices: () => [{ nodeId: "device:dev_mac", deviceId: "dev_mac", person: "usr_maya", home: "/Users/maya" }],
      shell: async (_n, s) => (sent.push(s.person), { exitCode: 0 }),
      personOf: () => "usr_maya",
    },
  });
  assert.equal(seam.remote!("dev_mac", "usr_leo"), null);
  await seam.remote!("dev_mac", "usr_maya")!.run({ command: "true", cwd: "/", env: {}, onData: () => undefined, signal: new AbortController().signal });
  assert.deepEqual(sent, ["usr_maya"]);
});

test("a command goes over a secure link only: it can carry a key", async () => {
  const sent: string[] = [];
  const relay = createShellRelay(new Map([["device:dev_mac", { secure: false, peer: { open: true, send: (d: string) => sent.push(d) }, device: { person: "usr_maya", home: "/Users/maya" } }]]), () => "1");
  await assert.rejects(relay.run("device:dev_mac", { person: "usr_maya", command: "true", cwd: "/", env: {}, onData: () => undefined, signal: new AbortController().signal }), /secure link/);
  assert.deepEqual(sent, []);
});

test("the yes on the computer is for one person: another signed in on the same account is asked again", async (t) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-access-"));
  t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  let asked = 0;
  const make = () => createComputerAccess({ dataDir: data, ask: async () => (asked++, true) });
  await make().allowed("https://space.test", "Northwind", "usr_maya");
  await make().allowed("https://space.test", "Northwind", "usr_maya");
  assert.equal(asked, 1);
  await make().allowed("https://space.test", "Northwind", "usr_leo");
  assert.equal(asked, 2);
});
