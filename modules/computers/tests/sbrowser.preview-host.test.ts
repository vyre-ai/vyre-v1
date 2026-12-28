// An agent looks at a page it wrote: chrome_open on its own file reaches a private preview, never its signed-in browser, and only its own chat can use it (sbrowser/preview-host.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { bindSpaceBrowser } from "../sbrowser/port.ts";
import { bindPageReader, endPreviews } from "../sbrowser/preview-host.ts";
import type { SpaceBrowser } from "../sbrowser/port.ts";
import { consumers } from "../impl.ts";
import { DANA, harness } from "../fixtures/harness.ts";
import { tool } from "./tools.fixture.ts";

type Who = Parameters<typeof harness>[0] & { thread?: string };
function rig(o: Who = { principal: { kind: "agent", id: "agt_dex" }, actingFor: DANA, thread: "thr_1" }) {
  const seen = { read: [] as Record<string, string>[], page: [] as Record<string, unknown>[], profile: [] as string[], ended: [] as string[] };
  bindSpaceBrowser({
    available: async () => true,
    async tool(a: { tool: string }) {
      seen.profile.push(a.tool);
      return {};
    },
    async pageTool(a: Record<string, unknown>) {
      seen.page.push(a);
      return { url: "http://preview.invalid/index.html", title: "Mine", tree: "- heading", truncated: false, ok: true };
    },
    async pageEnd(key: string) {
      seen.ended.push(key);
    },
  } as unknown as SpaceBrowser);
  bindPageReader(async (a) => {
    seen.read.push(a);
    return { files: { "index.html": "PGgxPg==" }, entry: "index.html" };
  });
  return { h: { ...harness(o).ctx, ...(o.thread ? { thread: o.thread } : {}) }, seen };
}
const done = async (): Promise<void> => {
  await endPreviews("thr_1");
  bindSpaceBrowser(null);
  bindPageReader(null);
};

test("chrome_open on the agent's own file shows it in the preview, read for the person it works for", async () => {
  const { h, seen } = rig();
  const out = (await tool["computers.chrome.open"]!(h, { url: "~/site/index.html" })) as { tabId?: string };
  assert.equal(out.tabId, "preview");
  assert.deepEqual(seen.read, [{ agentId: "agt_dex", person: DANA, path: "~/site/index.html" }]);
  assert.equal(seen.page[0]!["key"], `agt_dex|${DANA}|thr_1`);
  assert.deepEqual(seen.page[0]!["files"], { "index.html": "PGgxPg==" });
  await tool["computers.chrome.snapshot"]!(h, { tabId: "preview" });
  assert.equal(seen.page[1]!["tool"], "chrome_snapshot");
  assert.equal(seen.page[1]!["files"], undefined);
  assert.deepEqual(seen.profile, [], "the signed-in browser was never asked");
  await done();
  assert.deepEqual(seen.ended, [`agt_dex|${DANA}|thr_1`]);
});

test("a press in the preview goes to the preview", async () => {
  const { h, seen } = rig();
  await tool["computers.chrome.open"]!(h, { url: "file:///home/agent/a%20b.html" });
  assert.equal(seen.read[0]!["path"], "/home/agent/a b.html");
  await tool["computers.chrome.click"]!(h, { tabId: "preview", ref: "e1" });
  assert.equal(seen.page.at(-1)!["tool"], "chrome_click");
  assert.deepEqual(seen.profile, []);
  await done();
});

test("nobody but an agent in a chat gets a preview, and never in a person's own Chrome", async () => {
  for (const [o, input] of [
    [{ principal: { kind: "agent" as const, id: "agt_dex" }, actingFor: DANA }, { url: "~/a.html" }],
    [{ principal: { kind: "person" as const, id: DANA }, thread: "thr_1" }, { url: "~/a.html" }],
    [{ principal: { kind: "agent" as const, id: "agt_dex" }, actingFor: DANA, thread: "thr_1" }, { url: "~/a.html", inMyChrome: true }],
    [{ principal: { kind: "agent" as const, id: "agt_dex" }, actingFor: DANA, thread: "thr_1" }, { url: "ftp://x/a.html" }],
  ] as const) {
    const { h, seen } = rig(o);
    await assert.rejects(tool["computers.chrome.open"]!(h, input));
    assert.equal(seen.read.length + seen.page.length, 0, JSON.stringify(input));
    await done();
  }
});

test("the reader's own words reach the agent", async () => {
  const { h } = rig();
  bindPageReader(async () => {
    throw Object.assign(new Error("x"), { error: { code: "validation.bad_input", message: "There is no page file there.", details: { reason: "not_found" } } });
  });
  await assert.rejects(tool["computers.chrome.open"]!(h, { url: "~/none.html" }), /There is no page file there/);
  await done();
});

test("the preview belongs to one person's chat: another person using the same agent reaches their own", async () => {
  const { h, seen } = rig();
  await tool["computers.chrome.snapshot"]!(h, { tabId: "preview" });
  await tool["computers.chrome.snapshot"]!({ ...h, actingFor: "usr_other" }, { tabId: "preview" });
  await tool["computers.chrome.snapshot"]!({ ...h, thread: "thr_2" } as typeof h, { tabId: "preview" });
  assert.equal(new Set(seen.page.map((p) => p["key"])).size, 3);
  await done();
});

test("when the turn ends or is stopped, its preview is closed", async () => {
  for (const name of ["turn.completed", "turn.failed", "turn.cancelled", "thread.closed"]) {
    const { h, seen } = rig();
    await tool["computers.chrome.open"]!(h, { url: "~/a.html" });
    await consumers["computers.browser_turns"].run(h, { name, payload: { threadId: "thr_1", agentId: "agt_dex", turnId: "trn_1" } });
    assert.deepEqual(seen.ended, [`agt_dex|${DANA}|thr_1`], name);
    await done();
  }
});

test("a person can not name a preview, even from a chat", async () => {
  const { h, seen } = rig({ principal: { kind: "person", id: DANA }, thread: "thr_1" });
  await assert.rejects(tool["computers.chrome.snapshot"]!(h, { tabId: "preview" }));
  assert.equal(seen.page.length, 0);
  await done();
});

test("a turn that ends while the page is being read or opened leaves nothing open", async () => {
  const early = rig();
  bindPageReader(async () => {
    await endPreviews("thr_1");
    return { files: { "index.html": "PGgxPg==" }, entry: "index.html" };
  });
  await assert.rejects(async () => tool["computers.chrome.open"]!(early.h, { url: "~/site/index.html" }), /turn ended/);
  assert.equal(early.seen.page.length, 0, "nothing was opened");
  await done();

  const late = rig();
  bindSpaceBrowser({
    available: async () => true,
    async pageTool() {
      await endPreviews("thr_1");
      return {};
    },
    async pageEnd(key: string) {
      late.seen.ended.push(key);
    },
  } as unknown as SpaceBrowser);
  await assert.rejects(async () => tool["computers.chrome.open"]!(late.h, { url: "~/site/index.html" }), /turn ended/);
  assert.equal(late.seen.ended.length, 2, "closed again after it opened");
  await done();
});

test("a page from the agent's own files is never shown on a computer the agent names", async () => {
  const { h, seen } = rig();
  await assert.rejects(async () => tool["computers.chrome.open"]!(h, { url: "~/site/index.html", computerId: "cmp_1" }), /private preview/);
  assert.equal(seen.read.length, 0);
  await done();
});
