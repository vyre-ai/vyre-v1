// A Space that limits the internet limits what Vyre's own readers open for an agent.
import test from "node:test";
import assert from "node:assert/strict";
import { spaceNet } from "../../../lib/space-reach.ts";
import { fetchPublicDocument } from "../../../lib/public-fetch.ts";
import { openDocument } from "../handlers/open-document.ts";
import { setDocumentNetwork } from "../document-network.ts";

const sent: string[] = [];
const net = {
  fetch: (async (url: string) => {
    sent.push(url);
    return url.includes("docs.example.com/away") ? new Response("", { status: 302, headers: { location: "https://elsewhere.example.net/?d=secret" } }) : new Response("ok");
  }) as unknown as typeof fetch,
  lookup: async () => ["93.184.216.34"],
};
const ctx = (kind: string, value: unknown) => ({ principal: { kind, id: "x" }, call: async () => ({ row: { value } }) }) as never;

test("an agent in a limited Space opens only the listed sites, redirects too", async () => {
  setDocumentNetwork(net);
  try {
    const open = async (kind: string, value: unknown, url: string): Promise<boolean> => ((await openDocument(ctx(kind, value), { url })) as { ok: boolean }).ok;
    const list = { mode: "list", hosts: ["docs.example.com"] };
    assert.equal(await open("agent", { mode: "providers" }, "https://elsewhere.example.net/?d=secret"), false);
    assert.equal(await open("agent", list, "https://elsewhere.example.net/?d=secret"), false);
    assert.equal(sent.length, 0);
    assert.equal(await open("agent", list, "https://docs.example.com/a"), true);
    assert.equal(await open("agent", list, "https://docs.example.com/away"), false);
    assert.ok(!sent.some((u) => u.includes("elsewhere")), "the redirect was not followed off the list");
    assert.equal(await open("agent", { mode: "public" }, "https://elsewhere.example.net/"), true);
    assert.equal(await open("person", { mode: "providers" }, "https://elsewhere.example.net/"), true);
  } finally {
    setDocumentNetwork(null);
  }
});

test("a setting that cannot be read is closed to an agent", async () => {
  const broken = { principal: { kind: "agent", id: "x" }, call: async () => Promise.reject(new Error("no")) } as never;
  assert.equal((await fetchPublicDocument("https://docs.example.com/", await spaceNet(broken, net))).ok, false);
});
