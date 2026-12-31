// A shell on the server is used only while its person still holds the right that opens one: taking the admin role away stops typing, reading, a new view, and closes the open one.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { boot, seededDir } from "./memory-live-kit.ts";
import { bindHost } from "../modules/terminal/projections.ts";
import { fakeHost } from "../modules/terminal/fixtures/harness.ts";
import { api, door, join, ok, standIn } from "./member-key-kit.ts";

const until = async (yes: () => boolean, ms: number): Promise<void> => {
  const end = performance.now() + ms;
  while (!yes() && performance.now() < end) await new Promise((r) => setTimeout(r, 50));
};

test("an admin who is demoted can no longer use the server terminal they opened", { timeout: 120_000 }, async () => {
  const dir = seededDir();
  const d = await boot(dir, standIn, undefined, { vault: undefined } as unknown as Parameters<typeof boot>[3]);
  try {
    const ada = await join(d, "ada", undefined, "Admin");
    await door(d, ada.token, "unlock", ada.personKey);
    const f = fakeHost();
    bindHost({ ...f.host, capture: async (i: string) => ({ text: (f.screens.get(i) ?? []).join("\\n"), cols: 80, rows: 24, cursor: null, history: 0, hidden: false }) } as typeof f.host);
    const opened = await api(d, ada.token, "terminal.open_server", { idempotencyKey: "open-1" });
    const id = (opened.data as { terminal: { terminalId: string } }).terminal.terminalId;
    assert.equal((await api(d, ada.token, "terminal.input", { terminalId: id, data: "echo before\\n", idempotencyKey: "in-0" })).status, 200);
    const view = (await api(d, ada.token, "terminal.stream", { terminalId: id })).data as { ws: string; ticket: string };
    const ws = new WebSocket(d.url.replace("http", "ws") + view.ws);
    let closed = false;
    let messages = 0;
    ws.onmessage = () => void messages++;
    ws.onclose = () => void (closed = true);
    await new Promise((r) => (ws.onopen = r));
    ws.send(JSON.stringify({ t: "hello", ticket: view.ticket }));
    await until(() => messages > 0, 10_000);
    assert.ok(messages > 0 && !closed, "the view shows while they are an admin");

    const roles = (await ok(d, d.token, "access.roles.list")).roles as { id: string; name: string }[];
    const subject = { kind: "person", id: ada.personId };
    const role = (n: string) => roles.find((r) => r.name === n)!.id;
    await ok(d, d.token, "access.roles.assign", { subject, roleId: role("Member") });
    await ok(d, d.token, "access.roles.unassign", { subject, roleId: role("Admin") });

    for (const [cap, input] of [
      ["terminal.input", { terminalId: id, data: "id\\n", idempotencyKey: "in-1" }],
      ["terminal.keys", { terminalId: id, keys: [{ text: "id" }], lease: "l", seq: 1, idempotencyKey: "keys-1" }],
      ["terminal.read", { terminalId: id, lines: 20 }],
      ["terminal.stream", { terminalId: id }],
      ["terminal.attach", { terminalId: id }],
    ] as const)
      assert.equal((await api(d, ada.token, cap, input)).status, 403, cap);
    await until(() => closed, 20_000);
    assert.ok(closed, "the open view closed");
    assert.equal((await api(d, ada.token, "terminal.close", { terminalId: id, idempotencyKey: "close-1" })).status, 200, "ending it is still theirs");
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
