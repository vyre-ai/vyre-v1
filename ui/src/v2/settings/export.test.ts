// Export everything, on the Storage and backup page: the owner asks for one zip, waits for it and downloads it.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./index.ts";
import { maps } from "./live.ts";
import { fakeCtx, fakeEl, flush, manualClock, press, words } from "./test-dom.ts";

const OWNER = { "settings.whoami": { principal: { id: "per_1" } }, "settings.space-owner": { space: { owner: "per_1" } } };
const READY = { runId: "run_1", state: "ready", fileId: "file_1", name: "everything.zip", sizeBytes: 5, expiresAt: 1 };

async function storage(data: Record<string, unknown>, act: (a: string, input: unknown) => unknown = () => ({ runId: "run_1" })) {
  const el = fakeEl();
  const clock = manualClock();
  const saved: { name: string; clicked: boolean }[] = [];
  Object.assign(el, {
    ownerDocument: { createElement: () => { const a = { href: "", download: "", click() { saved.push({ name: a.download, clicked: true }); }, remove() {} }; return a; } },
    appendChild: () => {},
  });
  const k = fakeCtx(data, { view: "settings", start: ["still", "page=storage"], clock });
  k.ctx.data.act = async (a: string, input?: unknown) => { k.acts.push({ a, input }); return act(a, input); };
  mount(el as unknown as HTMLElement, k.ctx);
  await flush();
  const tick = async (ms = 3000) => { clock.advance(ms); await flush(); await flush(); };
  return { el, k, tick, saved };
}
const started = (k: { acts: { a: string; input: unknown }[] }) => k.acts.filter((x) => x.a === "settings.export-start").map((x) => (x.input as { idempotencyKey: string }).idempotencyKey);

test("only the owner may export", async () => {
  const { el } = await storage({ ...OWNER, "settings.space-owner": { space: { owner: "per_2" } } });
  assert.ok(words(el).includes("Only the owner can export this workspace."), words(el));
  assert.ok(!words(el).includes("Export everything"), words(el));
});

test("a person who may not read the workspace gets no export part", async () => {
  const { el } = await storage({});
  assert.ok(!words(el).includes("Export everything") && !words(el).includes("can export"), words(el));
  assert.ok(words(el).includes("An owner or admin looks after storage and backups."), words(el));
});

test("Export everything asks once, waits while it is packed, and then offers the download", async () => {
  let ready: unknown = null;
  const { el, k, tick } = await storage({ ...OWNER, "settings.export-status": () => ready });
  press(el, "Export everything");
  await flush();
  assert.equal(started(k).length, 1);
  assert.ok(started(k)[0]);
  assert.ok(words(el).includes("Packing the export."), words(el));
  assert.ok(!words(el).includes("Download"), words(el));
  await tick();
  assert.ok(words(el).includes("Packing the export."), words(el));
  ready = READY;
  await tick();
  assert.ok(words(el).includes("Download"), words(el));
  assert.ok(!words(el).includes("left out"), words(el));
  press(el, "Done");
  assert.ok(words(el).includes("Export everything"), words(el));
});

test("says how many files were left out, and whether that was all of them", async () => {
  for (const [left, kept, line] of [[2, 3, "2 files were left out because the service they live in could not give them."], [1, 3, "1 file was left out because the service it lives in could not give it."], [2, 0, "Every file was left out: the service they live in could not give them."]] as const) {
    const { el, tick } = await storage({ ...OWNER, "settings.export-status": { ...READY, leftOut: left, filesKept: kept } });
    press(el, "Export everything");
    await flush();
    await tick();
    assert.ok(words(el).includes(line), words(el));
    assert.ok(words(el).includes("NOT-EXPORTED.txt"), words(el));
  }
});

test("while a save is running it waits and asks again with the same key, and Cancel stops it", async () => {
  const { el, k, tick } = await storage(OWNER, () => { throw new Error("A save is still in progress."); });
  press(el, "Export everything");
  await flush();
  assert.ok(words(el).includes("A save is taking longer than usual."), words(el));
  await tick();
  assert.equal(started(k).length, 2);
  assert.equal(started(k)[0], started(k)[1]);
  press(el, "Cancel");
  await tick(20_000);
  assert.equal(started(k).length, 2);
  assert.ok(words(el).includes("Export everything"), words(el));
});

test("Cancel while packing stops asking", async () => {
  let asked = 0;
  const { el, tick } = await storage({ ...OWNER, "settings.export-status": () => { asked++; return null; } });
  press(el, "Export everything");
  await flush();
  await tick();
  const before = asked;
  press(el, "Cancel");
  await tick(20_000);
  assert.equal(asked, before);
  assert.ok(words(el).includes("Export everything"), words(el));
});

test("a refusal says why, a retry keeps the key, and the next export gets a new one", async () => {
  let fail = true;
  const { el, k, tick } = await storage({ ...OWNER, "settings.export-status": READY }, () => { if (fail) throw new Error("No room <here>."); return { runId: "run_1" }; });
  press(el, "Export everything");
  await flush();
  assert.ok(words(el).includes("The export did not start. No room <here>."), words(el));
  assert.ok(!el.innerHTML.includes("<here>"), "server words are escaped");
  fail = false;
  press(el, "Export everything");
  await flush();
  assert.equal(started(k)[0], started(k)[1]);
  await tick();
  press(el, "Done");
  press(el, "Export everything");
  await flush();
  assert.notEqual(started(k)[2], started(k)[1]);
});

test("an export that waits for a yes says so and does not pretend to pack", async () => {
  const { el } = await storage(OWNER, () => ({ status: "held" }));
  press(el, "Export everything");
  await flush();
  assert.ok(words(el).includes("Waiting for approval."), words(el));
  assert.ok(!words(el).includes("Packing"), words(el));
});

test("Download saves the whole zip under its name", async () => {
  const { el, tick, saved } = await storage({ ...OWNER, "settings.export-status": READY, "settings.export-file": { file: { name: "everything.zip", size: 5 } }, "settings.export-bytes": { base64: btoa("hello"), size: 5 } });
  press(el, "Export everything");
  await flush();
  await tick();
  press(el, "Download");
  await flush();
  await flush();
  assert.deepEqual(saved, [{ name: "everything.zip", clicked: true }]);
});

test("a download that comes short is not saved", async () => {
  const { el, tick, saved } = await storage({ ...OWNER, "settings.export-status": READY, "settings.export-file": { file: { name: "everything.zip", size: 9 } }, "settings.export-bytes": { base64: btoa("hello"), size: 5 } });
  press(el, "Export everything");
  await flush();
  await tick();
  press(el, "Download");
  await flush();
  await flush();
  assert.equal(saved.length, 0);
  assert.ok(words(el).includes("That did not download. Try again."), words(el));
});

test("export goes through the export and file capabilities", () => {
  assert.equal(maps.act?.["settings.export-start"]?.cap, "spaces.export");
  assert.equal(maps.get?.["settings.export-status"]?.cap, "backup.export_status");
  assert.equal(maps.get?.["settings.space-owner"]?.cap, "spaces.get");
  assert.equal(maps.get?.["settings.export-file"]?.cap, "files.get");
  assert.equal(maps.get?.["settings.export-bytes"]?.cap, "files.read");
  assert.deepEqual(maps.get?.["settings.export-bytes"]?.input?.({ fileId: "f", offset: 0, length: 4 }, undefined as never, undefined as never), { fileId: "f", as: "base64", offset: 0, length: 4 });
});
