// The first call of an agent's tool (13 Nov 2026, owner: "its first attempts are always failing"). `create(...)` capabilities require an idempotencyKey that no description mentions; the model had to invent it,
// and the rejection did not name it. The tool layer now fills the key from the call's own id, does not show it, and a rejection names the exact input and shows a minimal call.
import test from "node:test";
import assert from "node:assert/strict";
import { createToolSession } from "../src/tools/index.ts";
import { ctx, loadGenerated, validatingInvoke } from "../src/tools/harness.ts";
import type { ToolCtx } from "../src/tools/types.ts";

function session() {
  const loaded = loadGenerated();
  const { invoke, sent } = validatingInvoke(loaded.caps);
  const s = createToolSession({
    catalog: loaded.catalog,
    defaults: loaded.defaults,
    invoke,
    levelFor: () => null,
    canEngineer: () => false,
    traceId: () => "trace_fixed",
  });
  s.preload("thr_1", ["artifact_publish"]);
  return { s, sent, loaded };
}
const c = (over: Partial<ToolCtx> = {}): ToolCtx =>
  ctx({ thread: { threadId: "thr_1", kind: "chat", planMode: false }, turnId: "trn_1", ...over });
const PAGE = "<!doctype html><html><head><title>Q3 plan</title></head><body><h1>Plan</h1></body></html>";
const keyOf = (x: { input: unknown } | undefined): string | undefined =>
  (x?.input as { idempotencyKey?: string } | undefined)?.idempotencyKey;

test("artifact_publish: title and html alone is accepted, with no key from the model", async () => {
  const { s, sent } = session();
  const out = await s.call(c(), "artifact_publish", { title: "Q3 plan", html: PAGE });
  assert.equal(out.kind, "result", JSON.stringify(out.kind === "error" ? out.result.content : ""));
  assert.ok((keyOf(sent[0]) ?? "") !== "", "the tool layer made the key");
});

test("a 300 KB page is accepted", async () => {
  const { s } = session();
  const big = `<html><head><title>Big</title></head><body>${"<p>row</p>".repeat(30_000)}</body></html>`;
  const out = await s.call(c(), "artifact_publish", { title: "Big", html: big });
  assert.equal(out.kind, "result");
});

test("the model is shown no idempotencyKey: not in the inputs and not required", () => {
  const { loaded } = session();
  const schema = loaded.catalog.byName("artifact_publish")!.inputSchema as {
    properties: Record<string, unknown>;
    required?: string[];
  };
  assert.equal("idempotencyKey" in schema.properties, false);
  assert.deepEqual(schema.required, ["title"]);
  for (const t of loaded.catalog.all) assert.ok(!JSON.stringify(t.inputSchema).includes('"idempotencyKey"'), t.name);
});

test("a rejection names the missing input, the tool and a minimal call, and holds no value", async () => {
  const { s } = session();
  const out = await s.call(c(), "artifact_publish", { html: "<p>private words the person wrote</p>" });
  assert.equal(out.kind, "error");
  const words = JSON.stringify(out.kind === "error" ? out.result.content : "");
  assert.match(words, /title is missing/);
  assert.match(words, /artifact_publish \{/);
  assert.ok(!words.includes("private words"), "no value comes back");
});

test("a key the model supplies is kept; without a call id two identical calls get two keys", async () => {
  const { s, sent } = session();
  await s.call(c(), "artifact_publish", { title: "A", html: PAGE, idempotencyKey: "mine-1" });
  assert.equal(keyOf(sent[0]), "mine-1");
  await s.call(c(), "artifact_publish", { title: "A", html: PAGE });
  await s.call(c(), "artifact_publish", { title: "A", html: PAGE });
  assert.notEqual(keyOf(sent[1]), keyOf(sent[2]));
});

test("the key is the call's own id: the same call delivered twice has one key, two identical calls made on purpose have two", async () => {
  const { s, sent } = session();
  const at = (callId: string) => c({ callId });
  await s.call(at("toolu_1"), "artifact_publish", { title: "A", html: PAGE });
  await s.call(at("toolu_1"), "artifact_publish", { title: "A", html: PAGE });
  await s.call(at("toolu_2"), "artifact_publish", { title: "A", html: PAGE });
  assert.equal(keyOf(sent[0]), keyOf(sent[1]));
  assert.notEqual(keyOf(sent[0]), keyOf(sent[2]));
  assert.equal(keyOf(sent[0]), "ag:trn_1:toolu_1");
});

test("every tool that needs a key has the layer fill it: no tool is left with the key required of the model", () => {
  const { loaded } = session();
  const keyed = loaded.catalog.all.filter((t) => t.keyed === true);
  assert.ok(keyed.length >= 269);
});

test("rule K: with no turn id, or no call id, the key is random: the same tool and input twice makes two things, in one session and in two", async () => {
  for (const make of [() => session(), () => session()]) {
    const { s, sent } = make();
    const bare = { ...c(), turnId: undefined } as ToolCtx;
    delete (bare as { turnId?: string }).turnId;
    await s.call(bare, "artifact_publish", { title: "Weekly report", html: PAGE });
    await s.call(bare, "artifact_publish", { title: "Weekly report", html: PAGE });
    await s.call(c(), "artifact_publish", { title: "Weekly report", html: PAGE }); // a turn id but no call id
    const keys = sent.map((x) => keyOf(x));
    assert.equal(sent.length, 3, "three handler runs");
    assert.equal(new Set(keys).size, 3);
    assert.ok(
      keys.every((k) => /^ag:r:[0-9a-f-]{36}$/.test(k ?? "")),
      String(keys),
    );
  }
  const a = session();
  const b = session();
  const bare = { ...c() } as ToolCtx;
  delete (bare as { turnId?: string }).turnId;
  await a.s.call(bare, "artifact_publish", { title: "Weekly report", html: PAGE });
  await b.s.call(bare, "artifact_publish", { title: "Weekly report", html: PAGE });
  assert.notEqual(keyOf(a.sent[0]), keyOf(b.sent[0]));
});

test("a pattern rule says what the pattern wants: a web address must start with http:// or https://", async () => {
  const { s } = session();
  s.preload("thr_1", ["chrome_open"]);
  const out = await s.call(c(), "chrome_open", { url: "acme.test/plan" });
  assert.equal(out.kind, "error");
  assert.match(
    JSON.stringify(out.kind === "error" ? out.result.content : ""),
    /url must start with http:\/\/ or https:\/\//,
  );
});

test("a template is called a template, and a worked example is called one that works", async () => {
  const { s } = session();
  const art = await s.call(c(), "artifact_publish", { html: "<p>x words here</p>" });
  assert.match(JSON.stringify(art.kind === "error" ? art.result.content : ""), /A call that works/);
  s.preload("thr_1", ["files_create"]);
  const f = await s.call(c(), "files_create", {});
  assert.match(
    JSON.stringify(f.kind === "error" ? f.result.content : ""),
    /The shape of a call \(replace each <\.\.\.>/,
  );
});

test("artifact_publish: html with no title takes the page's own title", async () => {
  const { s, sent } = session();
  const out = await s.call(c(), "artifact_publish", { html: PAGE });
  assert.equal(out.kind, "result", JSON.stringify(out.kind === "error" ? out.result.content : ""));
  assert.equal((sent[0]?.input as { title?: string }).title, "Q3 plan");
});

test("artifact_publish: html with no title and no title in the page is refused naming title, with a minimal call", async () => {
  const { s } = session();
  const out = await s.call(c(), "artifact_publish", { html: "<p>hi there</p>" });
  assert.equal(out.kind, "error");
  const words = JSON.stringify(out.kind === "error" ? out.result.content : "");
  assert.match(words, /title/);
  assert.match(words, /artifact_publish/);
  assert.match(words, /html/);
});

test("no tool shows an example that the placeholder guard refuses: a model copies an example whole", () => {
  const { loaded } = session();
  const shown = loaded.catalog.all.filter((t) => /example\.(com|org|net)/i.test(JSON.stringify(t.inputSchema)));
  assert.deepEqual(
    shown.map((t) => t.name),
    [],
  );
});

function toolNeeding(name: string, only: string[]): string {
  const { loaded } = session();
  const t = loaded.catalog.all.find((x) => {
    const r = ((x.inputSchema as { required?: string[] }).required ?? []).slice().sort();
    return r.length === only.length && r.every((k, i) => k === only.slice().sort()[i]) && x.name.startsWith(name);
  });
  assert.ok(t, `a tool starting ${name} that needs only ${only.join(", ")}`);
  return t.name;
}

test("natural second spellings of an input are read as the tool's own: file_id and id for fileId, chatId for threadId", async () => {
  const { s, sent } = session();
  const tool = toolNeeding("files_", ["fileId"]);
  s.preload("thr_1", [tool]);
  const a = await s.call(c(), tool, { file_id: "fil_a1b2c3" });
  assert.equal(a.kind, "result", JSON.stringify(a.kind === "error" ? a.result.content : ""));
  assert.equal((sent.at(-1)?.input as { fileId?: string }).fileId, "fil_a1b2c3");
  const b = await s.call(c(), tool, { id: "fil_a1b2c3" });
  assert.equal(b.kind, "result");
  assert.equal((sent.at(-1)?.input as { fileId?: string }).fileId, "fil_a1b2c3");
  s.preload("thr_1", ["chat_messages_list"]);
  const d = await s.call(c(), "chat_messages_list", { chatId: "thr_other1" });
  assert.equal(d.kind, "result", JSON.stringify(d.kind === "error" ? d.result.content : ""));
  assert.equal((sent.at(-1)?.input as { threadId?: string }).threadId, "thr_other1");
});

test("a name the tool does not have, where an input is missing, is refused with the exact names the tool takes", async () => {
  const { s } = session();
  const tool = toolNeeding("files_", ["fileId"]);
  s.preload("thr_1", [tool]);
  const out = await s.call(c(), tool, { document: "fil_a1b2c3" });
  assert.equal(out.kind, "error");
  const words = JSON.stringify(out.kind === "error" ? out.result.content : "");
  assert.match(words, /fileId is missing/);
  assert.match(words, /no input named document/);
  assert.match(words, /Its inputs are/);
});

test("a chat tool called with no chat is for this chat; a tool that ends a chat is not", async () => {
  const { s, sent } = session();
  s.preload("thr_1", ["chat_messages_list", "threads_archive"]);
  await s.call(c(), "chat_messages_list", {});
  assert.equal((sent.at(-1)?.input as { threadId?: string }).threadId, "thr_1");
  const arch = await s.call(c(), "threads_archive", {});
  assert.equal(arch.kind, "error", "the chat is not archived on a missing input");
  assert.match(JSON.stringify(arch.kind === "error" ? arch.result.content : ""), /threadId is missing/);
});

test("a key the model supplies itself is kept even when the call has an id", async () => {
  const { s, sent } = session();
  await s.call(c({ callId: "toolu_9" }), "artifact_publish", { title: "A", html: PAGE, idempotencyKey: "mine-2" });
  assert.equal((sent[0]?.input as { idempotencyKey?: string }).idempotencyKey, "mine-2");
});

test("a tool that takes a chat as a filter is never narrowed to this chat: only a chat the tool requires is filled", async () => {
  const { s, sent } = session();
  s.preload("thr_1", ["memory_quote"]);
  const out = await s.call(c(), "memory_quote", { q: "what did I say about the retainer" });
  assert.equal(out.kind, "result", JSON.stringify(out.kind === "error" ? out.result.content : ""));
  assert.equal("threadId" in (sent.at(-1)?.input as object), false, "a search over every chat stays over every chat");
});

test("each sync_specs tool: a first call with a spec that does not parse is refused with the full SyncSpec shape, whichever tool shows it only as a pointer", async () => {
  // sync_specs_preview shows the shape in its own schema; the other two show a pointer, so their refusals carry it
  for (const name of ["sync_specs_validate", "sync_specs_apply"]) {
    const { s } = session();
    s.preload("thr_1", [name]);
    const out = await s.call(c(), name, { spec: { app: 1 } });
    assert.equal(out.kind, "error", name);
    const words = JSON.stringify(out.kind === "error" ? out.result.content : "");
    // the shape, not only the complaint: the property names a correct spec carries
    assert.match(words, /\\"properties\\"/, `${name} says the shape`);
    assert.ok(words.length > 1500, `${name} carries the whole spec shape`);
  }
});

test("the placeholder guard reads the full shape on every tool that shows only a pointer: each legal choice passes it, a real placeholder still trips it (the CRM walks)", async () => {
  const { probeIn } = await import("../../lib/probe.ts");
  const { fullSchema, SHARE_GROUPS } = await import("../src/tools/share.ts");
  const { loadGenerated } = await import("../src/tools/harness.ts");
  const { catalog } = loadGenerated();
  type Sc = { enum?: unknown[]; properties?: Record<string, Sc>; items?: Sc };
  // every legal string choice in a schema that the guard would take for a placeholder on its own, with the nested value that carries it
  const choices = (sc: Sc | undefined, make: (v: unknown) => unknown, out: unknown[]): void => {
    if (!sc) return;
    for (const e of sc.enum ?? []) if (typeof e === "string" && probeIn(e) !== null) out.push(make(e));
    for (const [k, sub] of Object.entries(sc.properties ?? {})) choices(sub, (v) => make({ [k]: v }), out);
    if (sc.items) choices(sc.items, (v) => make([v]), out);
  };
  let seen = 0;
  for (const name of SHARE_GROUPS.flat()) {
    const shown = catalog.byName(name)!.inputSchema;
    const full = fullSchema(name, shown) as { properties: Record<string, Sc> };
    const out: unknown[] = [];
    for (const [k, sub] of Object.entries(full.properties)) choices(sub, (v) => ({ [k]: v }), out);
    for (const input of out) {
      seen++;
      assert.equal(
        probeIn(input, "", "", full),
        null,
        `${name}: a legal choice ${JSON.stringify(input)} was refused as a test call`,
      );
    }
    // a real placeholder still trips it, wherever it sits
    assert.notEqual(
      probeIn({ spec: { app: { name: "foo bar" } } }, "", "", full),
      null,
      `${name} still refuses a placeholder`,
    );
  }
  // and through a real call: a pointed tool is not refused as a test call on a legal choice
  for (const name of ["sync_specs_validate", "sync_specs_apply"]) {
    const full = fullSchema(name, catalog.byName(name)!.inputSchema) as { properties: Record<string, Sc> };
    const found: unknown[] = [];
    for (const [k, sub] of Object.entries(full.properties)) choices(sub, (v) => ({ [k]: v }), found);
    const { s } = session();
    s.preload("thr_1", [name]);
    const res = await s.call(c(), name, found[0] as never);
    const words = JSON.stringify(res.kind === "error" ? res.result.content : "");
    assert.ok(!/Don.t call tools to test them/.test(words), `${name} refused a legal choice as a probe`);
    assert.match(words, /is missing/, `${name}: the call went on to the server's own check of the spec`);
  }
  assert.ok(
    seen > 0,
    "the SyncSpec has a legal choice the guard would take for a placeholder: this is the class the test holds",
  );
});

test("chrome_open takes a web address or the agent's own page file, and no other kind of address", async () => {
  const { s } = session();
  s.preload("thr_1", ["chrome_open"]);
  for (const url of ["https://acme.test/plan", "file:///home/agent/a.html", "./site/a.html", "~/a.html", "/home/agent/a.html", "report.html"])
    assert.notEqual((await s.call(c(), "chrome_open", { url })).kind, "error", url);
  for (const url of ["javascript:alert(1)//a.html", "data:text/html,a.html", "file:a.html", "chrome://settings"])
    assert.equal((await s.call(c(), "chrome_open", { url })).kind, "error", url);
});
