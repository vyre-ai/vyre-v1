// Hide from AI on a booted server: a contact whose name is written in a file is suggested, however many contacts the company has. The names are read page by page, so the last contact counts like the first.
import test from "node:test";
import assert from "node:assert/strict";
import { ok } from "./support/eco-live.ts";
import { world } from "./support/sync-live.ts";
import type { Daemon } from "../host/src/daemon/daemon.ts";

const letters = (n: number): string => {
  let s = "";
  for (let i = 0; i < 4; i++, n = Math.floor(n / 26)) s += String.fromCharCode(97 + (n % 26));
  return s;
};
const filler = (i: number): string => `Bo${letters(i)} Vu${letters(i)}`;

async function addContacts(d: Daemon, names: string[], tag: string): Promise<void> {
  for (let i = 0; i < names.length; i += 300)
    await ok(d, "records.bulk_upsert", {
      idempotencyKey: `names-${tag}-${i}`,
      type: "contact",
      match: ["email"],
      createOnly: true,
      runAutomations: false,
      rows: names.slice(i, i + 300).map((name, j) => ({ name, email: `${tag}${i + j}@x.test` })),
    });
}

test("a contact named in a file is suggested with 1, 501 and 3,000 contacts", { timeout: 300_000 }, async () => {
  const w = await world(true, {}, {});
  const d = w.d;
  try {
    const tree = (await ok(d, "files.tree", {})) as { roots: { key: string; folderId?: string }[] };
    const folderId = tree.roots.find((r) => r.folderId)!.folderId!;
    const seen: Record<string, { found: string[]; ms: number }> = {};
    const look = async (size: number, first: string, last: string): Promise<void> => {
      const made = await ok(d, "files.create", {
        folderId,
        name: `Notes ${size}.txt`,
        mime: "text/plain",
        content: { text: `Meeting notes. We spoke with ${first} about the lease. Then ${last} called back.` },
        idempotencyKey: `notes-${size}`,
      });
      const t = performance.now();
      const r = await ok(d, "files.redact.detect", { fileId: made.file.fileId });
      seen[size] = { found: r.suggestions.map((s: { text: string }) => s.text), ms: Math.round(performance.now() - t) };
      process.stderr.write(`[names] ${size}: ${JSON.stringify(r)} ${seen[size]!.ms} ms\n`);
    };
    const first = "Zorvan Quillfeather";
    await addContacts(d, [first], "a");
    await look(1, first, first);
    await addContacts(d, [...Array.from({ length: 499 }, (_, i) => filler(i)), "Ottoline Brackwater"], "b");
    await look(501, first, "Ottoline Brackwater");
    await addContacts(d, [...Array.from({ length: 2498 }, (_, i) => filler(1000 + i)), "Thessaly Wrenfield"], "c");
    await look(3000, first, "Thessaly Wrenfield");
    assert.deepEqual(
      Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, [...v.found].sort()])),
      {
        1: [first],
        501: ["Ottoline Brackwater", first],
        3000: ["Thessaly Wrenfield", first],
      },
    );
  } finally {
    await w.close();
  }
});
