// A folder closed to "only people I add", on a real server with a real file: its owner's own agent is out, by every way in, until the owner adds it by name. Their Personal files stay open to that agent.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, connect, newAgent, seededDir } from "./memory-live-kit.ts";
import { okAs, PEOPLE } from "./vault-turn-asker-kit.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const session = (h: Record<string, string | undefined>) => {
  const id = String(h["authorization"] ?? "").replace(/^Bearer /, "");
  if (id.startsWith("agt_")) {
    const [agent, actingFor] = id.split("+");
    return { space: "spc_core", principal: { kind: "agent", id: agent }, actingFor, device: "mac" };
  }
  return { space: "spc_core", principal: { kind: "person", id: PEOPLE.includes(id) ? id : "usr_olivia" }, device: "mac" };
};

test("a closed folder keeps out its owner's agent until it is added by name", { timeout: 240_000 }, async () => {
  const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now(), session } as never);
  try {
    await connect(d);
    const agent = await newAgent(d, "Zeb");
    const refusedTo = async (who: string, cap: string, input: Record<string, unknown>): Promise<boolean> =>
      okAs(d, who, cap, input).then(() => false, (e: Error) => {
        assert.match(e.message, /permission\.|not_found|no_grant/, `${cap}: refused for another reason`);
        return true;
      });
    // the owner of the Space, and a colleague who is an ordinary member
    for (const person of ["usr_olivia", "usr_mia"]) {
      const as = `${agent.id}+${person}`;
      const tree = await okAs(d, person, "files.tree", {});
      const root = (key: string): string => tree.roots.find((r: Any) => r.key === key).folderId;
      const folder = async (parentId: string, name: string): Promise<string> => (await okAs(d, person, "files.folder.create", { parentId, name })).folder.folderId;
      const file = async (folderId: string, text: string): Promise<string> => (await okAs(d, person, "files.create", { folderId, name: "zebrafish.md", content: { text } })).file.fileId;
      const top = await folder(root("shared_knowledge"), `Pay ${person}`);
      const inner = await folder(top, "Zebrafish 2026");
      const inTop = await file(top, "first secret");
      const inInner = await file(inner, "second secret");
      assert.equal((await okAs(d, as, "files.read", { fileId: inTop })).text, "first secret", "open: the agent reads it");

      await okAs(d, person, "access.audience_set", { resource: { type: "folder", id: top }, audience: "added" });
      await d.hooks!.pump();
      const tries: [string, Record<string, unknown>][] = [
        ["files.folder.get", { folderId: top }],
        ["files.folder.get", { folderId: inner }],
        ["files.list", { folder: top }],
        ["files.get", { fileId: inTop }],
        ["files.read", { fileId: inTop }],
        ["files.read", { fileId: inInner }],
        ["files.write", { fileId: inInner, content: { text: "changed" } }],
        ["files.rename", { fileId: inInner, name: "x.md" }],
        ["files.create", { folderId: top, name: "n.md", content: { text: "n" } }],
        ["files.create", { folderId: inner, name: "n.md", content: { text: "n" } }],
        ["files.folder.create", { parentId: inner, name: "N" }],
        ["files.folder.rename", { folderId: inner, name: "N" }],
      ];
      const open: string[] = [];
      for (const [cap, input] of tries) if (!(await refusedTo(as, cap, input))) open.push(`${cap} ${JSON.stringify(input)}`);
      assert.deepEqual(open, [], `${person}: ways in that stayed open`);
      const ids = [top, inner, inTop, inInner];
      for (const [cap, input] of [["search.query", { q: "zebrafish" }], ["files.folder.search", { q: "Zebrafish" }], ["files.tree", {}]] as const) {
        const got = JSON.stringify(await okAs(d, as, cap, input));
        assert.deepEqual(ids.filter((id) => got.includes(id)), [], `${person}: ${cap} names the closed folder`);
      }
      assert.equal((await okAs(d, person, "files.read", { fileId: inInner })).text, "second secret", "the owner still reads it, unchanged");

      await okAs(d, person, "access.share", { resource: { type: "folder", id: top }, subject: { kind: "agent", id: agent.id }, level: "view" });
      await d.hooks!.pump();
      assert.equal((await okAs(d, as, "files.read", { fileId: inInner })).text, "second secret", "added by name: the agent reads it");
      assert.ok(await refusedTo(as, "files.write", { fileId: inInner, content: { text: "changed" } }), "and still may not change it");

      const mine = await file(root("personal"), "my own note");
      assert.equal((await okAs(d, as, "files.read", { fileId: mine })).text, "my own note", "Personal files stay open to it");
    }
  } finally {
    await d.stop();
  }
});
