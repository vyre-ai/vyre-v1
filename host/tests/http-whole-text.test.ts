// What the server answers is readable for a phone, also when a text in it was cut through an emoji.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { requestListener } from "../src/daemon/http.ts";

test("half an emoji in an answer is sent as a sign every phone can read", async () => {
  const body = { data: { list: ["Mac \ud83d", "fine \u{1F600}"] } };
  const server = http.createServer(
    requestListener({ gateway: async () => ({ status: 200, headers: {}, body }), health: () => ({ ok: true }) }),
  );
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const { port } = server.address() as AddressInfo;
    const text = await (await fetch(`http://127.0.0.1:${port}/v1/devices/mine`, { method: "POST", body: "{}" })).text();
    assert.doesNotMatch(text, /\\ud[89a-f]/i);
    assert.deepEqual(JSON.parse(text), { data: { list: ["Mac \ufffd", "fine \u{1F600}"] } });
  } finally {
    await new Promise((done) => server.close(done));
  }
});
