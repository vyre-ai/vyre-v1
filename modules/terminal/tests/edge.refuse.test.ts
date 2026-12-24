// The list a command's proxy refuses (edge.ts): read at every admission, kept when Docker stops answering, and the local network is a flag. A real proxy on loopback, asked to CONNECT to addresses it must not reach.
import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createEdgeProvider } from "../edge.ts";
import { setKeyUseSink } from "../../../sandbox/src/egress-ledger.ts";

setKeyUseSink(() => undefined);
const KEY = `sk-refuse-${Math.random().toString(36).slice(2)}0123456789`;

function connectVia(proxy: string, authority: string): Promise<string> {
  const u = new URL(proxy);
  return new Promise((resolve) => {
    const s = net.connect(Number(u.port), u.hostname);
    let got = "";
    s.on("data", (d) => {
      got += d.toString("latin1");
      if (got.includes("\r\n")) {
        s.destroy();
        resolve(got.split("\r\n")[0] as string);
      }
    });
    s.on("error", () => resolve("error"));
    s.on("close", () => resolve(got.split("\r\n")[0] ?? ""));
    s.on("connect", () => s.write(`CONNECT ${authority} HTTP/1.1\r\nHost: ${authority}\r\n\r\n`));
  });
}

test("a Docker network is refused at every admission, and still when Docker stops answering", async () => {
  let asked = 0;
  const provider = createEdgeProvider({
    address: async () => "127.0.0.1",
    networks: async () => {
      asked++;
      if (asked > 1) throw new Error("docker did not answer");
      return ["172.17.0.0/16"];
    },
    lookup: async () => ["203.0.113.10"],
    connect: async () => net.connect(1, "127.0.0.1"),
  });
  const run = await provider.open([{ env: "K", itemId: "vit_k", value: KEY, hosts: ["api.example.com"] }]);
  try {
    const proxy = run.env["HTTPS_PROXY"] as string;
    for (let i = 0; i < 25; i++) assert.match(await connectVia(proxy, "172.17.0.9:443"), /403/, `admission ${i}`);
    assert.ok(asked >= 25, "the list was asked for at every admission");
  } finally {
    await run.close();
  }
});

test("a custom Docker address pool is refused, and still while Docker is silent", async () => {
  let asked = 0;
  const provider = createEdgeProvider({
    address: async () => "127.0.0.1",
    networks: async () => {
      asked++;
      if (asked > 1) throw new Error("docker did not answer");
      return ["10.200.1.0/24"];
    },
    pools: async () => ["10.200.0.0/16"],
    lookup: async () => ["203.0.113.10"],
    connect: async () => net.connect(1, "127.0.0.1"),
  });
  const run = await provider.open([{ env: "K", itemId: "vit_k", value: KEY, hosts: ["api.example.com"] }]);
  try {
    const proxy = run.env["HTTPS_PROXY"] as string;
    // a network that Docker has not made yet, inside the pool
    for (let i = 0; i < 4; i++) assert.match(await connectVia(proxy, "10.200.77.5:443"), /403/, `admission ${i}`);
  } finally {
    await run.close();
  }
});

test("when Docker has never answered, its default blocks are refused until it does", async () => {
  const provider = createEdgeProvider({
    address: async () => "127.0.0.1",
    networks: async () => {
      throw new Error("docker did not answer");
    },
    lookup: async () => ["203.0.113.10"],
    connect: async () => net.connect(1, "127.0.0.1"),
  });
  const run = await provider.open([{ env: "K", itemId: "vit_k", value: KEY, hosts: ["api.example.com"] }]);
  try {
    const proxy = run.env["HTTPS_PROXY"] as string;
    for (const target of ["172.17.0.9:443", "172.30.1.1:443", "192.168.1.10:443", "10.213.0.4:443", "10.9.9.9:443"])
      assert.match(await connectVia(proxy, target), /403/, target);
    assert.doesNotMatch(await connectVia(proxy, "203.0.113.50:443"), /403/, "a public address is still reached");
  } finally {
    await run.close();
  }
});

test("the local network is reached unless the flag says otherwise", async () => {
  const mk = (allowLan: boolean | undefined) =>
    createEdgeProvider({
      address: async () => "127.0.0.1",
      networks: async () => ["172.17.0.0/16"],
      lookup: async () => ["10.20.30.40"],
      connect: async () => net.connect(1, "127.0.0.1"),
      ...(allowLan === undefined ? {} : { allowLan }),
    });
  for (const [flag, expect] of [
    [undefined, /502|200/],
    [false, /403/],
  ] as const) {
    const run = await mk(flag).open([{ env: "K", itemId: "vit_k", value: KEY, hosts: ["api.example.com"] }]);
    try {
      assert.match(await connectVia(run.env["HTTPS_PROXY"] as string, "lan.example.com:443"), expect, String(flag));
    } finally {
      await run.close();
    }
  }
});

test("a network list that answers while the pools do not, on the first read, still refuses a block inside a custom pool", async () => {
  let poolReads = 0;
  const provider = createEdgeProvider({
    address: async () => "127.0.0.1",
    networks: async () => ["172.17.0.0/16"],
    pools: async () => (++poolReads === 1 ? null : []),
    lookup: async () => ["203.0.113.10"],
    connect: async () => net.connect(1, "127.0.0.1"),
  });
  const run = await provider.open([{ env: "K", itemId: "vit_k", value: KEY, hosts: ["api.example.com"] }]);
  try {
    const proxy = run.env["HTTPS_PROXY"] as string;
    assert.match(
      await connectVia(proxy, "10.200.77.5:443"),
      /403/,
      "the pools did not answer: the stand-in blocks stay",
    );
    assert.match(await connectVia(proxy, "172.17.0.9:443"), /403/, "and the network list is refused as ever");
    // a pools read answered (none configured): the stand-ins go, the networks Docker named stay refused
    assert.doesNotMatch(
      await connectVia(proxy, "10.200.77.5:443"),
      /403/,
      "an answer of none frees what was only a stand-in",
    );
    assert.match(await connectVia(proxy, "172.17.0.9:443"), /403/);
  } finally {
    await run.close();
  }
});
