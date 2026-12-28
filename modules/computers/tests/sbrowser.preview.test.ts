// An agent's look at its own page (images/space-browser/browserd/preview.ts), with a stand-in for Chromium: each test is one of guard's conditions and fails when that protection is taken out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createPreviews, PREVIEW_ORIGIN } from "../../../images/space-browser/browserd/preview.ts";
import type { LaunchFn } from "../../../images/space-browser/browserd/profiles.ts";

const b64 = (s: string) => Buffer.from(s).toString("base64");
const FILES = { "index.html": b64("<h1>mine</h1>"), "a b/x.css": b64("h1{}") };

interface Sent { method: string; params: Record<string, unknown> }
function rig(remove?: (dir: string) => Promise<void>) {
  let clock = 0;
  const made: { dir: string; ext: string | null; flags: readonly string[]; pipe: boolean; stopped: boolean; gone: boolean; calls: { tool: string; args: Record<string, unknown> }[]; sent: Sent[]; ask: (url: string, method?: string) => Sent }[] = [];
  const launch: LaunchFn = (dir, ext, _log, opts) => {
    let paused: (e: Record<string, unknown>) => void = () => undefined;
    const rec: (typeof made)[number] = {
      dir, ext, flags: opts.flags ?? [], pipe: opts.pipe === true, stopped: false, gone: false, calls: [], sent: [],
      ask(url, method = "GET") {
        const n = rec.sent.length;
        paused({ requestId: "r", request: { url, method } });
        return rec.sent[n]!;
      },
    };
    made.push(rec);
    return {
      async ready() {},
      stop() { rec.stopped = true; },
      // like Chromium: it is still writing to its folder for a moment after it is told to close
      async shutdown() {
        await new Promise((r) => setImmediate(r));
        writeFileSync(join(dir, "late-write"), "x");
        rec.stopped = rec.gone = true;
      },
      async tool(tool: string, args: Record<string, unknown>) {
        rec.calls.push({ tool, args });
        return { tabId: "t1" };
      },
      async attach() {
        return {
          async send(method: string, params: Record<string, unknown>) { rec.sent.push({ method, params }); return {}; },
          on(_e: string, f: (e: Record<string, unknown>) => void) { paused = f; },
          close() {},
        };
      },
    } as unknown as ReturnType<LaunchFn>;
  };
  const previews = createPreviews({ launch, log: () => undefined, now: () => clock, ...(remove ? { remove } : {}) });
  const open = (key = "agent:job", files: Record<string, string> = FILES) => previews.tool({ key, tool: "chrome_open", args: {}, files, entry: "index.html" });
  return { previews, made, open, tick: (ms: number) => (clock += ms) };
}

test("each look is a new browser with no extension and no way to a network", async () => {
  const r = rig();
  await r.open();
  await r.open();
  assert.equal(r.made.length, 2);
  assert.notEqual(r.made[0]!.dir, r.made[1]!.dir);
  assert.equal(r.made[0]!.stopped, true, "the earlier one is closed");
  assert.equal(existsSync(r.made[0]!.dir), false, "and its folder is gone");
  assert.equal(r.made[1]!.ext, null);
  assert.equal(r.made[1]!.pipe, true);
  // written out here: a flag taken out of the product's own list must turn this red
  for (const f of ["--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=<-loopback>", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--webrtc-ip-handling-policy=disable_non_proxied_udp"])
    assert.ok(r.made[1]!.flags.includes(f), f);
  await r.previews.endAll();
});

test("only the page's own files are answered; every other address is refused and none is passed on", async () => {
  const r = rig();
  await r.open();
  const b = r.made[0]!;
  assert.equal(b.sent[0]!.method, "Fetch.enable");
  assert.equal(b.calls.at(-1)!.args["url"], `${PREVIEW_ORIGIN}/index.html`);
  assert.equal(b.ask(`${PREVIEW_ORIGIN}/a%20b/x.css`).params["body"], FILES["a b/x.css"]);
  for (const url of ["http://127.0.0.1:9100/x", "https://example.com/", "https://preview.invalid.example.com/index.html", "http://preview.invalid/index.html"])
    assert.equal(b.ask(url).method, "Fetch.failRequest", url);
  assert.equal(b.ask(`${PREVIEW_ORIGIN}/..%2f..%2fetc/passwd`).params["responseCode"], 404);
  assert.equal(b.ask(`${PREVIEW_ORIGIN}/toString`).params["responseCode"], 404);
  assert.equal(b.ask(`${PREVIEW_ORIGIN}/index.html`, "POST").params["responseCode"], 404);
  assert.ok(!b.sent.some((s) => s.method === "Fetch.continueRequest"));
  await r.previews.endAll();
});

test("no saved sign-in is typed there, and nothing that sends or calls an address runs", async () => {
  const r = rig();
  await r.open();
  const run = (tool: string, args: Record<string, unknown>) => r.previews.tool({ key: "agent:job", tool, args });
  await assert.rejects(run("chrome_type", { ref: "e1", text: "#MyBank.password" }), /Saved sign-ins are never filled/);
  for (const t of ["chrome_send", "chrome_api", "chrome_net", "chrome_eval_net", "chrome_sources", "chrome_tabs"]) await assert.rejects(run(t, {}), /does not work on a preview/, t);
  await assert.rejects(run("chrome_open", { url: "https://example.com" }), /page file again/);
  await run("chrome_type", { ref: "e1", text: "hello", tabId: "another" });
  assert.equal(r.made[0]!.calls.at(-1)!.args["tabId"], "t1", "only the preview's own tab");
  await run("chrome_click", { ref: "e1", judgeOnly: true });
  assert.deepEqual(r.made[0]!.calls.at(-1)!.args, { ref: "e1", tabId: "t1", cleared: "pay" }, "a press is made, not held for a yes: it can reach nothing");
  await r.previews.endAll();
});

test("a page sent in pieces is put together for its own job only, within the same limits", async () => {
  const r = rig();
  const text = b64("<h1>sent in pieces</h1>");
  r.previews.put("agent:job", "u1", "index.html", text.slice(0, 8));
  r.previews.put("agent:job", "u1", "index.html", text.slice(8));
  await assert.rejects(r.previews.tool({ key: "other:job", tool: "chrome_open", args: {}, upload: "u1", entry: "index.html" }), /did not arrive/);
  await assert.rejects(r.previews.tool({ key: "agent:job", tool: "chrome_open", args: {}, upload: "u2", entry: "index.html" }), /did not arrive/);
  await r.previews.tool({ key: "agent:job", tool: "chrome_open", args: {}, upload: "u1", entry: "index.html" });
  r.made[0]!.ask(`${PREVIEW_ORIGIN}/index.html`);
  assert.equal(r.made[0]!.sent.at(-1)!.params["body"], text);
  const big = "A".repeat(1024 * 1024);
  assert.throws(() => {
    for (let i = 0; i < 12; i++) r.previews.put("agent:job", "u3", "a.bin", big);
  }, /too big/);
  assert.throws(() => {
    for (let i = 0; i < 501; i++) r.previews.put("agent:job", "u4", `f${i}`, "");
  }, /files/);
  await r.previews.endAll();
});

test("a selector with a dot is not taken for a saved sign-in", async () => {
  const r = rig();
  await r.open();
  await r.previews.tool({ key: "agent:job", tool: "chrome_click", args: { selector: "#menu.open" } });
  await assert.rejects(r.previews.tool({ key: "agent:job", tool: "chrome_type", args: { selector: "#a", text: "#Bank.password" } }), /never filled/);
  await r.previews.endAll();
});

test("one job's preview is nobody else's, and it ends with the job or after quiet minutes", async () => {
  const r = rig();
  await r.open("agent:job1");
  await assert.rejects(r.previews.tool({ key: "other:job1", tool: "chrome_snapshot", args: {} }), /No page of yours/);
  await assert.rejects(r.previews.tool({ key: "agent:job2", tool: "chrome_snapshot", args: {} }), /No page of yours/);
  await r.previews.end("agent:job1");
  assert.equal(r.made[0]!.stopped, true);
  assert.equal(existsSync(r.made[0]!.dir), false);
  await assert.rejects(r.previews.tool({ key: "agent:job1", tool: "chrome_snapshot", args: {} }), /No page of yours/);
  await r.open("agent:job3");
  r.tick(11 * 60_000);
  await r.previews.sweep();
  assert.equal(r.made[1]!.stopped, true);
});

test("a folder goes only after its browser has gone", async () => {
  const r = rig();
  await r.open();
  await r.open();
  assert.equal(r.made[0]!.gone, true, "the earlier browser had gone before the next one opened");
  assert.equal(existsSync(r.made[0]!.dir), false);
  await r.previews.endAll();
  assert.equal(existsSync(r.made[1]!.dir), false);
});

test("a folder that will not delete never stops the next look or a close", async () => {
  const r = rig(async () => {
    throw new Error("ENOTEMPTY");
  });
  await r.open();
  await r.open();
  assert.equal(r.made.length, 2);
  await r.previews.end("agent:job");
  await r.previews.endAll();
});

test("a close that arrives while the page is still opening closes it too", async () => {
  const r = rig();
  const opened = r.open();
  await r.previews.end("agent:job");
  await opened;
  assert.equal(r.made[0]!.gone, true);
});

test("never more than three preview browsers, also when many chats open at the same moment", async () => {
  const r = rig();
  const got = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => r.open(`agent:${i}`)));
  assert.equal(r.made.filter((m) => !m.stopped).length, 3);
  assert.equal(got.filter((g) => g.status === "fulfilled").length, 3);
  assert.match(String((got.find((g) => g.status === "rejected") as PromiseRejectedResult).reason), /Try again/);
  r.tick(1);
  await r.open("agent:later");
  assert.equal(r.made.filter((m) => !m.stopped).length, 3, "the oldest made room");
  await r.previews.endAll();
});
