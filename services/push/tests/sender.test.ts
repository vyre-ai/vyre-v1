// The server's sender against the real push service: what leaves the server, what Apple gets, and what the phone can open.
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createDecipheriv, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createPushService, pushServiceUrl } from "../../../host/src/seams/push-service.ts";
import { b64url, world } from "./world.ts";

const open = (key: Buffer, ticket: string, packet: string): Record<string, unknown> => {
  const b = Buffer.from(packet, "base64url");
  const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  d.setAAD(Buffer.from(`vyre-push-v1\n${ticket}`));
  d.setAuthTag(b.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString());
};

async function setup(t: TestContext, answer?: (n: number) => number | undefined) {
  const w = await world();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "push-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sent: string[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    sent.push(String(init.body));
    const forced = answer?.(sent.length);
    if (forced) return new Response("{}", { status: forced });
    const r = await w.text(new URL(url).pathname, String(init.body));
    return new Response(JSON.stringify(r.body), { status: r.status });
  }) as typeof fetch;
  const service = createPushService({ url: "https://push.test", dir, fetch: fetcher, now: () => w.clock.now, retryMs: [5] });
  const ticket = await w.ticket("aa", { key: service.server, sign: async () => "" });
  const key = randomBytes(32);
  const msg = { device: "dev_1", platform: "ios", token: ticket, key: b64url(key), id: "ntf_1", title: "Larkin GmbH needs you", deepLink: "vyre://task/fire-anna", tag: "anna-fire" };
  return { w, dir, sent, service, ticket, key, msg };
}

test("the phone can open what was sent, and nothing on the way carries a word of it", async (t) => {
  const { w, dir, sent, service, ticket, key, msg } = await setup(t);
  assert.equal(await service.send(msg), "ok");
  assert.equal(w.apple.length, 1);
  for (const out of [...sent, JSON.stringify(w.apple)])
    for (const word of ["Larkin", "GmbH", "fire-anna", "anna-fire", "ntf_1", "vyre://"]) assert.ok(!out.includes(word), word);
  const packet = (w.apple[0]!.body as { p: string }).p;
  const words = open(key, ticket, packet);
  assert.deepEqual([words.id, words.title, words.open], ["ntf_1", msg.title, msg.deepLink]);
  assert.throws(() => open(key, "another-ticket", packet));
  assert.equal(fs.statSync(path.join(dir, "push.key")).mode & 0o777, 0o600);
  assert.equal(createPushService({ url: "https://push.test", dir }).server, service.server, "the same key after a restart");
});

test("a device with no key, or not an iPhone, gets nothing at all", async (t) => {
  const { sent, service, msg } = await setup(t);
  await assert.rejects(service.send({ ...msg, key: "" }));
  await assert.rejects(service.send({ ...msg, platform: "android" }));
  assert.equal(sent.length, 0);
});

test("an ended ticket is gone, and a slow down is tried again later", async (t) => {
  const first = await setup(t);
  await first.w.ticket("aa", { key: first.service.server, sign: async () => "" });
  assert.equal(await first.service.send(first.msg), "gone");

  const busy = await setup(t, (n) => (n === 1 ? 429 : undefined));
  await assert.rejects(busy.service.send(busy.msg));
  while (!busy.w.apple.length) await new Promise((r) => setImmediate(r));
  assert.equal(busy.w.apple.length, 1);
  busy.service.close();
});

test("a push service that sends the request on to another address is not followed", async (t) => {
  const { dir, msg } = await setup(t);
  let followed = 0;
  const listen = async (handle: http.RequestListener): Promise<string> => {
    const server = http.createServer(handle);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    t.after(() => void server.close());
    return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  };
  const other = await listen((_req, res) => {
    followed++;
    res.end("{}");
  });
  const first = await listen((_req, res) => void res.writeHead(307, { location: `${other}/v1/send` }).end());
  const service = createPushService({ url: first, dir, retryMs: [] });
  t.after(() => service.close());
  await assert.rejects(service.send(msg));
  assert.equal(followed, 0);
});

test("only https, or a stand-in on this computer, is an address", () => {
  assert.equal(pushServiceUrl("https://push.example/x"), "https://push.example");
  assert.equal(pushServiceUrl("http://127.0.0.1:9"), "http://127.0.0.1:9");
  assert.equal(pushServiceUrl("http://push.example"), undefined);
  assert.equal(pushServiceUrl(undefined), undefined);
});
