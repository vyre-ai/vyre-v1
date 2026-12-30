import test from "node:test";
import assert from "node:assert/strict";
import { folderNotes, NOTES_ROOM } from "../folder-notes.ts";
import { memoryGuide } from "../../../lib/memory-guide.ts";

type F = { parent?: string; files?: Record<string, string>; closed?: boolean };

/** Folders by id; reading one that is closed, or a file in it, is refused the way the gate refuses. */
const world = (folders: Record<string, F>) => {
  const open = (id: string): F => {
    const f = folders[id];
    if (!f || f.closed) throw Object.assign(new Error("no"), { error: { code: "permission.denied" } });
    return f;
  };
  return (async (cap: string, input: { folderId?: string; folder?: string; fileId?: string }) => {
    if (cap === "files.folder.get") return { folder: { name: input.folderId, parentId: open(input.folderId!).parent } };
    if (cap === "files.list")
      return { files: Object.keys(open(input.folder!).files ?? {}).map((name) => ({ fileId: `${input.folder}/${name}`, name })) };
    const [folder, name] = input.fileId!.split("/") as [string, string];
    return { base64: Buffer.from(open(folder).files![name]!).toString("base64") };
  }) as never;
};

test("folder notes: the folder and each one above it, the nearest last, under either name", async () => {
  const read = world({
    top: { files: { "AGENTS.md": "Write in English." } },
    mid: { parent: "top", files: { "plan.md": "not a note" } },
    low: { parent: "mid", files: { "CLAUDE.md": "Write in Dutch." } },
  });
  const got = await folderNotes(read, "low", "usr_1");
  assert.deepEqual(got.files.map((f) => `${f.folderName}/${f.name}`), ["top/AGENTS.md", "low/CLAUDE.md"]);
  assert.ok(got.text.indexOf("Write in English.") < got.text.indexOf("Write in Dutch."));
  assert.ok(!got.text.includes("not a note"));
});

test("folder notes: a folder the person may not open gives nothing, and nothing above it is reached", async () => {
  const read = world({
    top: { files: { "CLAUDE.md": "top secret" } },
    mid: { parent: "top", closed: true, files: { "CLAUDE.md": "mid secret" } },
    low: { parent: "mid", files: { "CLAUDE.md": "mine" } },
  });
  const got = await folderNotes(read, "low", "usr_1");
  assert.ok(got.text.includes("mine"));
  assert.ok(!got.text.includes("secret"), got.text);
});

test("folder notes: two names with the same words are given once, and Vyre's old guide not at all", async () => {
  const read = world({
    low: { files: { "CLAUDE.md": "same", "AGENTS.md": "same" } },
    top: { files: { "CLAUDE.md": memoryGuide("Cy", "secret map") } },
  });
  assert.equal((await folderNotes(read, "low", "usr_1")).files.length, 1);
  assert.deepEqual(await folderNotes(read, "top", "usr_1"), { text: "", files: [] });
});

test("folder notes: when they are too long the nearest stay whole and the rest is cut, saying how to read it", async () => {
  const read = world({
    top: { files: { "CLAUDE.md": "t".repeat(NOTES_ROOM) } },
    low: { parent: "top", files: { "CLAUDE.md": "n".repeat(100) } },
  });
  const got = await folderNotes(read, "low", "usr_1");
  assert.ok(got.text.includes("n".repeat(100)));
  assert.ok(got.text.includes("files_read with fileId top/CLAUDE.md"));
  // exactly the room between them: nothing past the limit goes in
  assert.equal((got.text.match(/t{20,}/g) ?? []).join("").length, NOTES_ROOM - 100);
});

test("folder notes: characters no engine can be started with are left out, and a file Windows saved as UTF-16 reads", async () => {
  const read = world({ low: { files: { "CLAUDE.md": "one\u0000 two\u0007\n\tthree" } } });
  assert.ok((await folderNotes(read, "low", "usr_1")).text.endsWith("one two\n\tthree"));
  const wide = Buffer.from("\ufeffWrite in Dutch.", "utf16le");
  for (const bytes of [wide, Buffer.from(wide).swap16()]) {
    const utf = (async (cap: string) =>
      cap === "files.folder.get" ? { folder: { name: "low" } } : cap === "files.list" ? { files: [{ fileId: "f", name: "CLAUDE.md" }] } : { base64: bytes.toString("base64") }) as never;
    assert.ok((await folderNotes(utf, "low", "usr_1")).text.endsWith("\n\nWrite in Dutch."));
  }
});
