// The sandbox proxies and the shared address guard (lib/net-guard.ts refusalOf, re-exported by egress-policy.ts): a real pass-through proxy asked to CONNECT to a loopback listener in each spelling, and the sandbox's
// own stricter list for the list and public rules.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createEgressProxy } from "../src/index.ts";
import { addressRefusal } from "../src/egress-policy.ts";
import type { Cidr } from "../src/egress-policy.ts";

const OWN: Cidr[] = [
  { address: "192.0.2.77", prefix: 32, family: 4 },
  { address: "172.17.0.0", prefix: 16, family: 4 },
];

test("the list and public rules also refuse a NAT64 address, as the sandbox's own list always did", () => {
  assert.notEqual(addressRefusal("64:ff9b::808:808", OWN), null);
  assert.notEqual(addressRefusal("::ffff:7f00:1", OWN), null);
  assert.equal(addressRefusal("93.184.216.34", OWN), null);
});

test("a pass-through proxy asked to CONNECT to a loopback listener by any spelling does not connect", async () => {
  let reached = 0;
  const target = net.createServer((s) => {
    reached++;
    s.destroy();
  });
  await new Promise<void>((r) => target.listen(0, "127.0.0.1", r));
  const port = (target.address() as net.AddressInfo).port;
  const proxy = createEgressProxy({ allow: [], passThrough: { refuse: async () => OWN } });
  const pp = (await proxy.listen()).port;
  const ask = (authority: string): Promise<string> =>
    new Promise((resolve) => {
      const s = net.connect(pp, "127.0.0.1");
      let got = "";
      s.on("data", (d) => {
        got += d.toString("latin1");
        if (got.includes("\r\n")) {
          s.destroy();
          resolve(got.split("\r\n")[0] as string);
        }
      });
      s.on("error", () => resolve("error"));
      s.on("connect", () => s.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`));
      setTimeout(() => (s.destroy(), resolve("timeout")), 1500);
    });
  try {
    for (const form of [
      "127.0.0.1",
      "[::ffff:7f00:1]",
      "[::ffff:7f00:0001]",
      "[0:0:0:0:0:ffff:7f00:1]",
      "[::ffff:127.0.0.1]",
      "[64:ff9b::7f00:1]",
      "[2002:7f00:1::]",
      "[::1]",
    ]) {
      const line = await ask(`${form}:${port}`);
      assert.match(line, /403|400|error/, `${form}: ${line}`);
    }
    assert.equal(reached, 0, "nothing reached the loopback listener");
  } finally {
    await proxy.close();
    target.close();
  }
});
