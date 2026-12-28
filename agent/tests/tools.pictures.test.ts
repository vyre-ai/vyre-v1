// Pictures a tool returns are handed to the model as pictures by the engine, not as base64 words in the result (step 5): files_read of a picture and chrome_screenshot name the file in `pictures`,
// and the base64 bytes stay out of the result content.
import test from "node:test";
import assert from "node:assert/strict";
import { buildCatalog, createToolSession } from "../src/tools/index.ts";
import { ctx, loadGenerated } from "../src/tools/harness.ts";
import { IMAGE_MAX_BASE64 } from "../../lib/images.ts";

const PNG_B64 = Buffer.from(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 1, 2, 3])).toString("base64");

test("files_read of a picture tells the engine which file holds the picture and leaves the base64 out of the result", async () => {
  const loaded = loadGenerated();
  const session = createToolSession({
    catalog: loaded.catalog,
    defaults: loaded.defaults,
    levelFor: () => "manage",
    invoke: async (cap, _input, seed) => ({
      status: "ok",
      output:
        cap === "files.read"
          ? { base64: PNG_B64, mime: "image/png", size: 11, version: 1, truncated: false }
          : { cap },
      traceId: seed.trace?.traceId ?? "tr",
    }),
  });
  const out = await session.call(ctx(), "files_read", { fileId: "fil_pic1" });
  assert.equal(out.kind, "result");
  if (out.kind !== "result") return;
  const content = out.result.content as { data: Record<string, unknown>; pictures?: string[] };
  assert.deepEqual(content.pictures, ["fil_pic1"]);
  assert.deepEqual([content.data["mime"], content.data["size"], content.data["truncated"]], ["image/png", 11, false]);
  assert.equal(content.data["base64"], undefined, "the bytes travel as the picture, not as result text");
  assert.ok(!JSON.stringify(content).includes(PNG_B64));
});

test("files_read of a picture that explicitly asks as base64 keeps its bytes and carries no picture marker", async () => {
  const loaded = loadGenerated();
  const session = createToolSession({
    catalog: loaded.catalog,
    defaults: loaded.defaults,
    levelFor: () => "manage",
    invoke: async (cap, _input, seed) => ({
      status: "ok",
      output:
        cap === "files.read"
          ? { base64: PNG_B64, mime: "image/png", size: 11, version: 1, truncated: false }
          : { cap },
      traceId: seed.trace?.traceId ?? "tr",
    }),
  });
  const out = await session.call(ctx(), "files_read", { fileId: "fil_pic1", as: "base64" });
  assert.equal(out.kind, "result");
  if (out.kind !== "result") return;
  const content = out.result.content as { data: Record<string, unknown>; pictures?: string[] };
  assert.equal(content.pictures, undefined);
  assert.equal(content.data["base64"], PNG_B64);
});

test("files_read of a picture over the inline limit or a cut read names the file and leaves no base64 in the text", async () => {
  const loaded = loadGenerated();
  const huge = "A".repeat(IMAGE_MAX_BASE64 + 4);
  const outputs: Record<string, Record<string, unknown>> = {
    fil_huge: { base64: huge, mime: "image/png", size: huge.length, version: 1, truncated: false },
    fil_cut: { base64: PNG_B64, mime: "image/png", size: 11, version: 1, truncated: true },
    fil_cuttext: { text: "not a picture", mime: "image/png", size: 11, version: 1, truncated: true },
  };
  const session = createToolSession({
    catalog: loaded.catalog,
    defaults: loaded.defaults,
    levelFor: () => "manage",
    invoke: async (cap, input, seed) => ({
      status: "ok",
      output: cap === "files.read" ? outputs[String(input["fileId"])] : { cap },
      traceId: seed.trace?.traceId ?? "tr",
    }),
  });
  for (const id of Object.keys(outputs)) {
    const out = await session.call(ctx(), "files_read", { fileId: id });
    assert.equal(out.kind, "result", id);
    if (out.kind !== "result") continue;
    const content = out.result.content as { data: Record<string, unknown>; pictures?: string[] };
    assert.deepEqual(content.pictures, [id], id);
    assert.equal(content.data["base64"], undefined, `${id}: no bytes in the result`);
    assert.ok(!JSON.stringify(content).includes("AAAA"), `${id}: no base64 in the text`);
    assert.ok(!JSON.stringify(content).includes(PNG_B64), `${id}: no base64 in the text`);
  }
});

test("files_read of a text file stays plain text and carries no picture", async () => {
  const loaded = loadGenerated();
  const session = createToolSession({
    catalog: loaded.catalog,
    defaults: loaded.defaults,
    levelFor: () => "manage",
    invoke: async (cap, _input, seed) => ({
      status: "ok",
      output:
        cap === "files.read"
          ? { text: "hello", mime: "text/plain", size: 5, version: 1, truncated: false }
          : { cap },
      traceId: seed.trace?.traceId ?? "tr",
    }),
  });
  const out = await session.call(ctx(), "files_read", { fileId: "fil_txt1" });
  assert.equal(out.kind, "result");
  if (out.kind !== "result") return;
  const content = out.result.content as { data: Record<string, unknown>; pictures?: string[] };
  assert.equal(content.pictures, undefined);
  assert.equal(content.data["text"], "hello");
});

test("chrome_screenshot tells the engine which saved screenshot file holds the picture", async () => {
  const loaded = loadGenerated();
  const session = createToolSession({
    catalog: loaded.catalog,
    defaults: loaded.defaults,
    levelFor: () => "manage",
    invoke: async (cap, _input, seed) => ({
      status: "ok",
      output:
        cap === "computers.chrome.screenshot"
          ? { fileId: "fil_shot1", width: 640, height: 4096, pageWidth: 640, pageHeight: 9000, scale: 1 }
          : { cap },
      traceId: seed.trace?.traceId ?? "tr",
    }),
  });
  session.preload(ctx().thread.threadId, ["chrome_screenshot"]);
  const out = await session.call(ctx(), "chrome_screenshot", { fullPage: true });
  assert.equal(out.kind, "result");
  if (out.kind !== "result") return;
  const content = out.result.content as { data: Record<string, unknown>; pictures?: string[] };
  assert.deepEqual(content.pictures, ["fil_shot1"]);
  assert.equal(content.data["fileId"], "fil_shot1");
});
