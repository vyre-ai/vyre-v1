// An agent's computer lists what is listening on it, beside its jobs.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import net from "node:net";
import { openPorts, PORTS_CMD } from "../ports.ts";

test("one row for each port that is listening, with the program when it is known", () => {
  const out = openPorts("L 1F90 111\nL 1F90 222\nL 0016 333\nP 222 node\nP 111 node\ngarbage\n");
  assert.deepEqual(out, [{ port: 22 }, { port: 8080, program: "node" }]);
  assert.deepEqual(openPorts(""), []);
});

/** What the command says about these ports, read up to three times until it names each one in `wanted`.
 * Three reads: the command reads every process on the machine, and /proc/net/tcp can leave a line out while sockets come and go.
 * Only these ports' lines are kept: openPorts keeps the lowest 100, and a busy build machine listens on more, so a new server's high port fell off the end. */
function read(wanted: number[], others: number[] = []) {
  const hex = [...wanted, ...others].map((p) => p.toString(16).toUpperCase().padStart(4, "0"));
  let found: ReturnType<typeof openPorts> = [];
  for (let n = 0; n < 3 && !wanted.every((w) => found.find((p) => p.port === w)?.program); n++) {
    const out = execFileSync(PORTS_CMD[0], PORTS_CMD.slice(1), { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
    found = openPorts(out.split("\n").filter((l) => !l.startsWith("L ") || hex.includes(l.split(" ")[1] ?? "")).join("\n"));
  }
  return found;
}

test("on a real Linux the command finds a server that was just started", { skip: process.platform !== "linux" }, async () => {
  const server = net.createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = (server.address() as net.AddressInfo).port;
    const found = read([port]);
    assert.ok(found.find((p) => p.port === port)?.program, "the port, with the program that holds it");
  } finally {
    server.close();
  }
});

test("Docker's own name server is not listed, and a program is named by how it was started", { skip: process.platform !== "linux" }, async () => {
  const hidden = net.createServer();
  const own = net.createServer();
  await new Promise<void>((r) => hidden.listen(0, "127.0.0.11", r));
  await new Promise<void>((r) => own.listen(0, "127.0.0.1", r));
  try {
    const found = read([(own.address() as net.AddressInfo).port], [(hidden.address() as net.AddressInfo).port]);
    assert.equal(found.find((p) => p.port === (hidden.address() as net.AddressInfo).port), undefined);
    assert.equal(found.find((p) => p.port === (own.address() as net.AddressInfo).port)?.program, "node");
  } finally {
    hidden.close();
    own.close();
  }
});
