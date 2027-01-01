// A server that already holds the model loads it as it starts; one that does not fetches nothing until a search asks.
import test from "node:test";
import assert from "node:assert/strict";
import { createLocalEmbedder } from "../local-embedder.ts";

const files = (here: boolean) => {
  const seen = { loads: 0 };
  return { seen, name: "m", here: () => here, load: async () => ((seen.loads += 1), { model: new Uint8Array(), tokenizer: "{}" }) };
};
const turn = () => new Promise((r) => setImmediate(r));

test("files already on the server are loaded at the start, with no search", async () => {
  const f = files(true);
  createLocalEmbedder({ files: f });
  await turn();
  assert.equal(f.seen.loads, 1);
});

test("a server without the files fetches nothing until a search asks", async () => {
  const f = files(false);
  const e = createLocalEmbedder({ files: f });
  await turn();
  assert.equal(f.seen.loads, 0);
  e.status();
  assert.equal(f.seen.loads, 1);
});
