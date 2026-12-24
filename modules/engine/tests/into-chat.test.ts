// What an agent is given beside its context (memory lines, its memory map, the guide and the skills in its work folder) is read into its chat, so words from outside mark that chat first (kernel law 6).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { recallFor } from "../recall.ts";
import { prepareWorkFolder, roleBlocks } from "../session.ts";
import { syncNativeSkills } from "../skills-native.ts";
import type { SessionSpec, TurnInput } from "../../../agent/src/turn-engine/types.ts";

const spec = { agent: { id: "agt_a" }, asker: "usr_a", threadId: "thr_1" } as unknown as SessionSpec;

function reads() {
  const seen: Array<{ cap: string; into?: string | undefined }> = [];
  const call = async (cap: string, _input: unknown, _as?: string, into?: string): Promise<unknown> => {
    seen.push({ cap, into });
    if (cap === "memory.pointer") return { lines: [{ ref: "fact_1", title: "Fee", fact: "4000", path: "memory" }] };
    if (cap === "skills.list") return { skills: [{ name: "intake", tier: "space", source: "x", hash: "h" }] };
    return {};
  };
  return {
    call,
    all: (cap: string) => (
      assert.ok(
        seen.some((s) => s.cap === cap),
        `${cap} was read`,
      ),
      seen.filter((s) => s.cap === cap && s.into !== "thr_1")
    ),
  };
}

test("recalled memory is read into the chat", async () => {
  const r = reads();
  const body = "What did we agree with Harbor Holdings about the retainer fee?";
  await recallFor(r.call, {
    ...spec,
    trigger: { id: "m1", author: { kind: "person", id: "usr_a" }, body },
  } as unknown as TurnInput);
  assert.deepEqual(r.all("memory.pointer"), []);
});

test("the memory map in the instructions is read into the chat", async () => {
  const r = reads();
  await roleBlocks(r.call)(spec);
  assert.deepEqual(r.all("memory.map.get"), []);
});

test("the guide and the skills in the work folder are read into the chat", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "into-chat-"));
  try {
    const guide = reads(),
      skills = reads();
    await prepareWorkFolder(guide.call, dir, spec).catch((e: NodeJS.ErrnoException) => assert.equal(e.code, "ENOENT"));
    assert.deepEqual(guide.all("memory.map.get"), []);
    await syncNativeSkills({ call: skills.call }, "claude_code", "agt_a", "usr_a", dir, "thr_1");
    assert.deepEqual(skills.all("skills.list"), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
