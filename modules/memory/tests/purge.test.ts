// P-CC_39: memory.notes.erase removes one note for good: the note row and its words, the Markdown file in Files, its graph node with the edges and links that touch it, and its layout positions. A fact that cited the note
// stays and no longer points at it; other notes are untouched; erasing twice is `erased: false`; a file Files no longer has does not stop it, any other refusal does and leaves the note.
import test from "node:test";
import assert from "node:assert/strict";
import { indexGraph } from "../handlers/graph.ts";
import { noteErase } from "../handlers/purge.ts";
import { erase } from "../handlers/facts.ts";
import { hostCalls } from "../impl.ts";
import { contractErrors, DAY, eventErrors, harness, NOW, seedFact } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const FILES: Record<string, { name: string; text: string }> = {
  fil_gone0001: { name: "Pat.md", text: "# Pat\nPat has a secret trust. See [[Intake]]." },
  fil_keep0001: { name: "Intake.md", text: "# Intake\nBack to [[Pat]]." },
};

function setup(extra: Record<string, (i: Record<string, unknown>) => unknown> = {}): Harness {
  return harness({
    respond: {
      "files.get": (i) => {
        const f = FILES[String(i["fileId"])]!;
        return {
          file: {
            fileId: i["fileId"],
            folderId: "fld_notes",
            name: f.name,
            ownerId: "usr_dana",
            createdAt: NOW - DAY,
            updatedAt: NOW,
            kind: "markdown",
          },
        };
      },
      "files.folder.get": () => ({ folder: { path: "Agents/Intake/memory/notes" } }),
      "files.read": (i) => ({ text: FILES[String(i["fileId"])]!.text }),
      "agents.list": () => ({ agents: [{ agentId: "agt_intake", name: "Intake" }] }),
      "files.delete": () => ({ ok: true }),
      "files.purge": () => ({ purged: true }),
      ...extra,
    },
  });
}

async function indexed(h: Harness): Promise<{ goneNote: string; keepNote: string }> {
  await indexGraph(h.ctx, { entity: "file", id: "fil_gone0001", seq: 1 });
  await indexGraph(h.ctx, { entity: "file", id: "fil_keep0001", seq: 2 });
  const notes = h.rows("SELECT note_id, file_id FROM memory_notes");
  const noteOf = (file: string): string => String(notes.find((n) => n["file_id"] === file)!["note_id"]);
  return { goneNote: noteOf("fil_gone0001"), keepNote: noteOf("fil_keep0001") };
}

test("erase removes the note, its file, its graph node and links and its words, and leaves the other note", async () => {
  const h = setup();
  const { goneNote, keepNote } = await indexed(h);
  assert.equal(h.rows("SELECT * FROM memory_notes").length, 2);
  const out = await noteErase(h.ctx, { noteId: goneNote, idempotencyKey: "k1" });
  assert.deepEqual(out, { erased: true });
  assert.deepEqual(contractErrors("memory.notes.erase", "out", out), []);
  assert.deepEqual(
    h.rows("SELECT note_id FROM memory_notes").map((r) => r["note_id"]),
    [keepNote],
  );
  assert.deepEqual(
    h.rows("SELECT node_id FROM memory_graph_nodes").map((r) => r["node_id"]),
    ["note:fil_keep0001"],
  );
  assert.equal(
    h.rows("SELECT * FROM memory_graph_edges WHERE from_id = ? OR to_id = ?", "note:fil_gone0001", "note:fil_gone0001")
      .length,
    0,
  );
  assert.deepEqual(
    [h.calls("files.delete")[0]?.input["fileId"], h.calls("files.purge")[0]?.input["fileId"]],
    ["fil_gone0001", "fil_gone0001"],
  );
  assert.ok(
    !JSON.stringify([h.rows("SELECT * FROM memory_notes"), h.rows("SELECT * FROM memory_graph_nodes")]).includes(
      "secret trust",
    ),
    "the words are gone",
  );
  assert.deepEqual(
    h.named("note.erased").map((e) => e.payload),
    [{ noteId: goneNote }],
  );
  for (const e of h.named("note.erased")) assert.deepEqual(eventErrors(e.name, e.payload), []);
  assert.deepEqual(await noteErase(h.ctx, { noteId: goneNote, idempotencyKey: "k2" }), { erased: false });
});

test("a file Files no longer has does not stop the erase; any other refusal does and leaves the note in place", async () => {
  const a = setup({
    "files.delete": () => {
      throw Object.assign(new Error("gone"), { error: { code: "validation.not_found" } });
    },
  });
  const { goneNote } = await indexed(a);
  assert.deepEqual(await noteErase(a.ctx, { noteId: goneNote, idempotencyKey: "k1" }), { erased: true });
  const b = setup({
    "files.purge": () => {
      throw Object.assign(new Error("hold"), { error: { code: "permission.on_hold" } });
    },
  });
  const { goneNote: n2 } = await indexed(b);
  await assert.rejects(
    noteErase(b.ctx, { noteId: n2, idempotencyKey: "k1" }),
    (e) => (e as { error?: { code?: string } }).error?.code === "permission.on_hold",
  );
  assert.equal(b.rows("SELECT * FROM memory_notes WHERE note_id = ?", n2).length, 1);
});

/** Governance, with a hold on `on`. */
const heldOn = (on: string) => (i: unknown) => ({
  held: (i as { input: { items: { id: string; under?: string[] }[] } }).input.items.filter((x) => x.id === on || x.under?.includes(on)).map((x) => x.id),
  overridden: false,
});

const holding = (on: string) => ({ "host.hook.call.governance.on_hold": heldOn(on) });

test("a note on legal hold stays with its file: by itself, its file, or the folder its file lies in", async () => {
  for (const by of ["note", "file", "folder"]) {
    let on = "nothing";
    const h = setup({
      "host.hook.call.governance.on_hold": (i) => heldOn(on)(i),
      "host.hook.call.files.held": () => ({ held: by === "folder" }),
    });
    const { goneNote } = await indexed(h);
    on = by === "note" ? goneNote : by === "file" ? "fil_gone0001" : on;
    await assert.rejects(() => noteErase(h.ctx, { noteId: goneNote, idempotencyKey: "k1" }), /on legal hold/, by);
    assert.equal(h.rows("SELECT * FROM memory_notes").length, 2, by);
    assert.equal(h.calls("files.delete").length + h.calls("files.purge").length, 0, by);
  }
});

test("a fact on legal hold stays, and so does everything asked for with it: by who it is about, who said it, the chat it came from, and through a copy", async () => {
  for (const on of ["rec_pat0001", "usr_said001", "thr_from001", "fct_copy"]) {
    const h = harness({ admin: true, respond: holding(on) });
    seedFact(h, { id: "fct_held", layer: "person", text: "KEEPWORDS", sourcePerson: "usr_said001", sourceRef: "thr_from001" });
    h.db.run("UPDATE memory_facts SET subject = 'rec_pat0001'");
    seedFact(h, { id: "fct_copy", layer: "space", text: "KEEPWORDS" });
    h.db.run("UPDATE memory_facts SET promoted_from = 'fct_held' WHERE id = 'fct_copy'");
    seedFact(h, { id: "fct_free", layer: "person", text: "free" });
    await assert.rejects(() => erase(h.ctx, { factIds: ["fct_free", "fct_held"] }), /on legal hold/, on);
    assert.equal(h.rows("SELECT id FROM memory_facts").length, 3, on);
    assert.deepEqual(await hostCalls["memory.held"](h.ctx, { factId: "fct_held" }), { held: true }, on);
    assert.deepEqual(await hostCalls["memory.held"](h.ctx, { factId: "fct_free" }), { held: false }, on);
  }
});

test("an agent's memory on legal hold: the look ahead says so, and erasing it is refused", async () => {
  const h = harness({ respond: holding("rec_pat0001") });
  seedFact(h, { id: "fct_agent", layer: "agent", agentId: "agt_desk", text: "KEEPWORDS" });
  h.db.run("UPDATE memory_facts SET subject = 'rec_pat0001'");
  assert.equal((await hostCalls["memory.erase_agent"](h.ctx, { agentId: "agt_desk", dry: true })).held, true);
  await assert.rejects(() => hostCalls["memory.erase_agent"](h.ctx, { agentId: "agt_desk", dry: false }), /on legal hold/);
  assert.equal(h.rows("SELECT id FROM memory_facts").length, 1);
});
