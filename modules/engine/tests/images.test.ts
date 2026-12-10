// A picture attached to a chat, read for the model (modules/engine/images.ts, issue #976): read as the person the turn runs for, sent only when it is a picture every key provider
// takes and small enough to send inline; anything else is no picture to the model.
import test from "node:test";
import assert from "node:assert/strict";
import { IMAGE_MAX_BASE64, readImage } from "../images.ts";

const B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString("base64");

function call(answer: unknown) {
  const asked: Array<{ cap: string; input: unknown; as?: string }> = [];
  const fn = async (cap: string, input: unknown, as?: string): Promise<unknown> => {
    asked.push({ cap, input, ...(as !== undefined ? { as } : {}) });
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { fn, asked };
}

test("a PNG is read as the asker, as base64, and comes back with its type", async () => {
  const c = call({ base64: B64, mime: "image/png", size: 4, version: 1, truncated: false });
  assert.deepEqual(await readImage(c.fn, "usr_dana", "fil_1"), { mediaType: "image/png", data: B64 });
  assert.deepEqual(c.asked, [{ cap: "files.read", input: { fileId: "fil_1", as: "base64" }, as: "usr_dana" }]);
});

test("JPEG, GIF and WebP are pictures; a type with parameters is read by its name", async () => {
  for (const mime of ["image/jpeg", "image/gif", "image/webp", "IMAGE/PNG; charset=binary"])
    assert.notEqual(await readImage(call({ base64: B64, mime, truncated: false }).fn, "u", "f"), null, mime);
});

test("anything else is no picture: another type, a cut read, an empty or too large file, or a read refused", async () => {
  const cases: Array<[string, unknown]> = [
    ["a PDF", { base64: B64, mime: "application/pdf", truncated: false }],
    ["an SVG", { base64: B64, mime: "image/svg+xml", truncated: false }],
    ["cut short", { base64: B64, mime: "image/png", truncated: true }],
    ["empty", { base64: "", mime: "image/png", truncated: false }],
    ["too large", { base64: "A".repeat(IMAGE_MAX_BASE64 + 4), mime: "image/png", truncated: false }],
    ["refused", new Error("access.denied")],
  ];
  for (const [what, answer] of cases) assert.equal(await readImage(call(answer).fn, "u", "f"), null, what);
});
