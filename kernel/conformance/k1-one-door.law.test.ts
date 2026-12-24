// @nocache  (reads files and modules outside its import closure)
// K1. One door: every effect on the store or the world goes through the door. The test the design names: a part that opens a socket or the database
// directly fails to build. "Fails to build" is scripts/boundaries.ts (B2 for the database, B4 for fetch), so the law is stated against that checker.
// Also K1's guard on the kernel itself: it imports nothing from another ring (scripts/kernel-guard.test.ts holds the real-tree half).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reach } from "./reach.ts";

/** One finding of the boundaries checker. */
type Violation = { rule: string; spec?: string; count?: number };
const { checkSources } = await reach("scripts/boundaries.ts");

const config = JSON.parse(readFileSync(new URL("../../scripts/boundaries.json", import.meta.url), "utf8")) as never;
const allowlist = JSON.parse(readFileSync(new URL("../../scripts/allowlist.json", import.meta.url), "utf8")) as never;
const build = (file: string, src: string) => checkSources({ [file]: `${src}\n` }, config, allowlist);

test("K1: a part that opens the database directly fails to build", () => {
  for (const file of ["modules/records/x.ts", "agent/src/x.ts", "ui/src/x.ts", "apps/app/src/x.ts"]) {
    const found = build(file, `import { DatabaseSync } from "node:sqlite";`);
    assert.ok(
      found.some((v: Violation) => v.rule === "B2" || v.rule === "layer" || v.rule === "B6"),
      `${file} opening node:sqlite must fail`,
    );
  }
});

test("K1: a part in a screen or an app that calls the network directly fails to build", () => {
  for (const file of ["ui/src/x.ts", "apps/app/src/x.ts"]) {
    assert.ok(build(file, `export const f = () => fetch("https://example.com");`).some((v: Violation) => v.rule === "B4"));
  }
});

test("K1: the kernel imports nothing from another ring", () => {
  for (const spec of ["../../../host/src/invoke.ts", "../../../agent/src/x.ts", "../../../modules/gate/impl.ts", "ws"]) {
    assert.ok(build("kernel/src/log/x.ts", `import x from "${spec}"; export default x;`).length >= 1, spec);
  }
});

const SOCKETS = ["node:dns", "cross-spawn", "imapflow", "playwright-core", "node-fetch", "node:net", "node:tls", "node:http", "node:https", "node:http2", "node:dgram", "undici", "ws", "node:child_process", "node:worker_threads"];
const { applyIoBaseline } = await reach("scripts/boundaries.ts");

test("K1: a part in modules or agent that opens a socket or spawns a process directly fails to build, unless today's baseline lists it", () => {
  for (const file of ["modules/records/x.ts", "agent/src/x.ts"]) {
    for (const spec of SOCKETS) {
      const found = build(file, `import x from "${spec}"; export default x;`);
      assert.ok(found.some((v: Violation) => v.rule === "B9"), `${file} importing ${spec} must fail as B9`);
    }
    for (const call of ["fetch(u)", "new WebSocket(u)", "new XMLHttpRequest()"]) {
      assert.ok(build(file, `export const f = (u) => ${call};`).some((v: Violation) => v.rule === "B9"), `${file} using ${call} must fail`);
    }
    assert.deepEqual(build(file, `export const f = (ctx, u) => ctx.fetch(u);`).filter((v: Violation) => v.rule === "B9"), [], "a call through an injected port is not a direct call");
  }
  const found = build("modules/mail/x.ts", `export const f = (u) => fetch(u);`);
  assert.equal(applyIoBaseline(found, { entries: { "modules/mail/x.ts": { fetch: 1 } } }).failing.length, 0, "listed: passes now");
  assert.equal(applyIoBaseline(found, { entries: {} }).failing.length, 1, "not listed: fails");
  assert.equal(applyIoBaseline([], { entries: { "modules/gone.ts": { fetch: 1 } } }).stale.length, 1, "a listed use that is gone is reported");
});

test("K1: the ways round the ban are caught too: the global by another name, a built-in module without an import, the function held in a variable", () => {
  for (const file of ["modules/records/x.ts", "agent/src/x.ts"]) {
    for (const code of [
      `export const f = (u) => globalThis.fetch(u);`,
      `export const f = (u) => globalThis["fetch"](u);`,
      `export const net = process.getBuiltinModule("node:net");`,
      `const f = fetch; export const g = (u) => f(u);`,
      `export const h = (run) => run(fetch);`,
    ]) {
      assert.ok(build(file, code).some((v: Violation) => v.rule === "B9"), `${file}: ${code} must fail`);
    }
  }
});

test("K1: the baseline is a count per file and name, so a second direct call in a file that already has one fails", () => {
  const two = build("modules/mail/x.ts", `export const f = (u) => fetch(u) && fetch(u);`);
  assert.equal(two[0]?.count, 2);
  assert.equal(applyIoBaseline(two, { entries: { "modules/mail/x.ts": { fetch: 1 } } }).failing.length, 1, "one listed, two used: fails");
  assert.equal(applyIoBaseline(two, { entries: { "modules/mail/x.ts": { fetch: 2 } } }).failing.length, 0);
  assert.equal(applyIoBaseline(build("modules/mail/x.ts", `export const f = (u) => fetch(u);`), { entries: { "modules/mail/x.ts": { fetch: 2 } } }).stale.length, 1, "listed two, one left: lower it");
});

test("K1: more ways round the ban are caught (pass 2): global, self, fetch?.(), createRequire, node:cluster and node:vm, and a second import in a file that already has one", () => {
  for (const file of ["modules/records/x.ts", "agent/src/x.ts"]) {
    for (const code of [
      `export const f = (u) => global.fetch(u);`,
      `export const f = (u) => self.fetch(u);`,
      `export const f = (u, ctx) => ctx.x ?? fetch?.(u);`,
      `import { createRequire } from "node:module"; export const r = createRequire(import.meta.url);`,
      `export const get = () => { return fetch; };`,
      `const { fetch } = globalThis; export const f = fetch;`,
      `import cluster from "node:cluster"; export default cluster;`,
      `import vm from "node:vm"; export default vm;`,
    ]) {
      assert.ok(build(file, code).some((v: Violation) => v.rule === "B9"), `${file}: ${code} must fail`);
    }
  }
  const two = build("modules/mail/x.ts", `import a from "node:net"; import b from "node:net"; export default [a, b];`);
  assert.equal(two.find((v: Violation) => v.spec === "node:net")?.count, 2, "two imports of the same module are two uses");
  assert.equal(applyIoBaseline(two, { entries: { "modules/mail/x.ts": { "node:net": 1 } } }).failing.length, 1);
});

test("K1: an interface that declares a fetch method is not a call", () => {
  const found = build("modules/mail/x.ts", `export interface Net {\n  fetch(url: string): Promise<Response>;\n  readonly fetch2: number;\n}`);
  assert.deepEqual(found.filter((v: Violation) => v.rule === "B9"), []);
});

test("K1: the usual defaults for an injected port are caught too (pass 4): ?? fetch, || fetch, a ternary, an arrow that returns it, bind and call, Reflect.get on the global, EventSource, sendBeacon, Worker, node:inspector", () => {
  for (const file of ["modules/records/x.ts", "agent/src/x.ts"]) {
    for (const code of [
      `export const f = (deps) => deps.fetch ?? fetch;`,
      `export const f = (deps) => deps.fetch || fetch;`,
      `export const f = (ok, other) => (ok ? fetch : other);`,
      `export const f = () => fetch;`,
      `export const f = fetch.bind(globalThis);`,
      `export const f = (u) => fetch.call(globalThis, u);`,
      `export const f = (u) => Reflect.get(globalThis, "fetch")(u);`,
      `export const f = (u) => new EventSource(u);`,
      `export const f = (u, d) => navigator.sendBeacon(u, d);`,
      `export const f = (u) => new globalThis.Worker(u);`,
      `import i from "node:inspector"; export default i;`,
    ]) {
      assert.ok(build(file, code).some((v: Violation) => v.rule === "B9"), `${file}: ${code} must fail`);
    }
    assert.deepEqual(build(file, `export interface P { fetch: Fetcher; readonly fetch2?: number }\nexport const g = (ctx) => ctx.fetch(1);`).filter((v: Violation) => v.rule === "B9"), [], "a property named fetch and a call through a port are not the global");
  }
});
