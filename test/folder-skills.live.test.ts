// Skills used everywhere on a Mac, moved in on a booted Personal Space after the last look: they become the person\x27s own skills, keys cut out, and a second run leaves them as they are.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { loadConfig } from "../host/src/daemon/config.ts";
import type { FolderFinder, FoundFolder } from "../client/src/session-import/folders.ts";
import { folderBringer } from "../ui/src/v2/welcome/bring-folders.ts";
import { lastLook } from "../ui/src/v2/welcome/last-look.ts";
import { boot, ok as okOf, seededDir } from "./support/eco-live.ts";

test("a skill from the computer becomes the person\x27s own, its key cut out, and is not written over", async () => {
  const dir = seededDir();
  const d = await boot(dir, undefined as never, { config: loadConfig(["--data-dir", dir, "--port", "0", "--space-kind", "personal"], {}, "1.2.3") });
  try {
    const call = async (cap: string, input: unknown): Promise<unknown> => okOf(d, cap, input as object);
    const key = ["sk", "ant", "api03", "A".repeat(40)].join("-");
    const you = { key: "you", kind: "you", name: "you", chats: [], items: [{ key: "s", kind: "skill", name: "Ship it" }] } as unknown as FoundFolder;
    const move = async (body: string): Promise<void> => {
      const finder = {
        now: () => Date.now(),
        folders: {
          find: async () => [you],
          read: async () => [
            { path: "SKILL.md", text: `---\nname: ship-it\ndescription: Ship the shop\n---\n${body}`, cut: false },
            { path: "notes.md", text: `Key: ${key}`, cut: false },
            { path: ".mcp.json", text: "{}", cut: false },
          ],
        } as unknown as FolderFinder,
      };
      const looked = (await lastLook(finder, [you])).looked();
      assert.equal(await (await folderBringer(finder, call, looked)).rest(), true);
    };
    const mine = async () => ((await call("skills.page", {})) as { mine: Array<{ skillId: string; name: string }> }).mine.filter((s) => s.name === "ship-it");

    await move(`Use ${key} to ship.`);
    const first = await mine();
    assert.equal(first.length, 1);
    const got = JSON.stringify(await call("skills.view", { skillId: first[0]!.skillId }));
    assert.match(got, /to ship\./);
    assert.ok(!got.includes(key), "the key came along");
    assert.ok(!got.includes(".mcp.json"), "a tool server came along");

    await move("Something else.");
    assert.equal((await mine()).length, 1);
    assert.match(JSON.stringify(await call("skills.view", { skillId: first[0]!.skillId })), /to ship\./);
  } finally {
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
