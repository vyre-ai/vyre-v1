// An open desktop view asks every few seconds whether its person may still see the agent. When nobody can answer that, the view ends: no answer is a no, and the picture never goes on because a question failed.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createComputeStream } from "../src/routes/compute-stream.ts";

for (const how of ["an error", "silence"] as const)
  test(`a desktop view ends when the question who may see it meets ${how}, and no new view opens`, async (t) => {
    let answers = true;
    const stream = createComputeStream({
      poll: async (pass) => (pass === "vcc_node" ? { serverId: "srv_1" } : null),
      open: async () => ({ nodeId: "srv_1", personId: "usr_dana", input: false }),
      maySee: async () => {
        if (!answers && how === "silence") return new Promise<boolean>(() => {});
        if (!answers) throw new Error("the agents module does not answer");
        return true;
      },
      mayInput: async () => false,
      recheckMs: 20,
      answerMs: 200,
      secure: () => true,
    });
    const server = http.createServer((_q, r) => r.writeHead(404).end());
    server.on("upgrade", (req, socket, head) => stream.upgrade(req, socket, head));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const at = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
    t.after(() => {
      stream.close();
      server.closeAllConnections();
      server.close();
    });

    // the computer: it opens every view it is asked for
    const node = new WebSocket(`${at}/compute/stream`, { headers: { authorization: "Bearer vcc_node" } } as never);
    const linked = new Promise<void>((r) => node.addEventListener("message", () => r(), { once: true }));
    let asked = 0;
    node.addEventListener("message", (e) => {
      const m = JSON.parse(String(e.data)) as { t?: string; view?: string };
      if (m.t !== "open") return;
      asked += 1;
      node.send(JSON.stringify({ t: "opened", view: m.view }));
    });
    await linked;

    const look = async () => {
      const ws = new WebSocket(`${at}/computers/cmt_1/ws?ticket=x`);
      const closed = new Promise<"ended">((r) => ws.addEventListener("close", () => r("ended")));
      const opened = await new Promise<boolean>((r) => {
        ws.addEventListener("open", () => r(true));
        ws.addEventListener("error", () => r(false));
      });
      const pong = (): Promise<void> => {
        const got = new Promise<void>((r) => ws.addEventListener("message", () => r(), { once: true }));
        ws.send(JSON.stringify({ t: "ping", seq: 1 }));
        return got;
      };
      return { opened, closed, pong };
    };
    const view = await look();
    assert.equal(view.opened, true);
    for (let i = 0; i < 5; i++) await view.pong();

    answers = false;
    const late = new Promise<"still open">((r) => setTimeout(() => r("still open"), 3_000).unref());
    assert.equal(await Promise.race([view.closed, late]), "ended");
    assert.equal((await look()).opened, false, "nor a new one");
    assert.equal(asked, 1, "the computer was never asked for the second");
  });

test("when somebody takes the controls of a desktop, everybody else's view ends at once, also one that was just opening, and the holder's stays", async (t) => {
  let slow = false;
  let asked = 0;
  const stream = createComputeStream({
    poll: async (pass) => (pass === "vcc_node" ? { serverId: "srv_1" } : null),
    open: async (ticket) => ({ nodeId: "srv_1", personId: ticket, input: false }),
    maySee: async () => {
      asked += 1;
      if (slow) await new Promise((r) => setTimeout(r, 100));
      return true;
    },
    mayInput: async () => false,
    secure: () => true,
  });
  const server = http.createServer((_q, r) => r.writeHead(404).end());
  server.on("upgrade", (req, socket, head) => stream.upgrade(req, socket, head));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const at = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => {
    stream.close();
    server.closeAllConnections();
    server.close();
  });
  const node = new WebSocket(`${at}/compute/stream`, { headers: { authorization: "Bearer vcc_node" } } as never);
  const linked = new Promise<void>((r) => node.addEventListener("message", () => r(), { once: true }));
  node.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data)) as { t?: string; view?: string };
    if (m.t === "open") node.send(JSON.stringify({ t: "opened", view: m.view }));
  });
  await linked;
  const look = async (who: string) => {
    const ws = new WebSocket(`${at}/computers/cmt_1/ws?ticket=${who}`);
    const closed = new Promise<void>((r) => ws.addEventListener("close", () => r()));
    const opened = await new Promise<boolean>((r) => {
      ws.addEventListener("open", () => r(true));
      ws.addEventListener("error", () => r(false));
    });
    return { ws, opened, closed };
  };
  const ada = await look("usr_ada");
  const olivia = await look("usr_olivia");
  assert.equal(ada.opened && olivia.opened, true);
  slow = true;
  const before = asked;
  const late = look("usr_ada");
  while (asked === before) await new Promise((r) => setTimeout(r, 5));
  assert.equal(stream.endOthers("cmt_other", "usr_olivia"), 0);
  assert.equal(stream.endOthers("cmt_1", "usr_olivia"), 1);
  await ada.closed;
  assert.equal((await late).opened, false, "it asked before, and is answered yes after: still nothing");
  const pong = new Promise<void>((r) => olivia.ws.addEventListener("message", () => r(), { once: true }));
  olivia.ws.send(JSON.stringify({ t: "ping", seq: 1 }));
  await pong;
});
