// Step 7, "one place for all files": an agent puts its files in the right folder by itself. A real server and a real agent turn: in a project\x27s chat a file made with no folder is in the project\x27s folder;
// outside a project it is in the person\x27s own files.
import test from "node:test";
import assert from "node:assert/strict";
import { bootReach } from "./support/reach-kit.ts";
import { createLiveProvider } from "../ui/src/v2/provider/live.ts";
import { maps } from "../ui/src/v2/files/live.ts";
import { loadFront, loadInside } from "../ui/src/v2/files/place.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this
const note = (name: string) => ({ name, content: { text: "Hello" } });

test("a file an agent makes in a project chat lands in the project\x27s folder", { timeout: 115_000 }, async () => {
  const r = await bootReach();
  try {
    const made = await r.must("owner", "projects.create", { type: "project", title: "Tidewater" });
    const channelId = made.project?.channelId ?? made.channelId;
    const folderId = made.project?.folderId ?? made.folderId;
    assert.ok(channelId && folderId, JSON.stringify(made).slice(0, 600));
    const threadId = (await r.must("owner", "channels.get", { channelId })).channel.mainThreadId;
    await r.must("owner", "threads.add_agent", { threadId, agentId: r.assistant("owner"), mode: "lead" });
    const inside = await r.chain("owner", [{ k: "f", tool: "files_create", input: () => note("plan.md") }], undefined, undefined, threadId);
    assert.equal(inside["f"]?.ok, true, inside["f"]?.text);
    const list = await r.must("owner", "files.list", { folder: folderId });
    assert.deepEqual(list.files.map((f: { name: string }) => f.name), ["plan.md"]);

    const outside = await r.chain("owner", [{ k: "f", tool: "files_create", input: () => note("own.md") }]);
    assert.equal(outside["f"]?.ok, true, outside["f"]?.text);
    const mine = await r.must("owner", "files.list", { section: "personal" });
    assert.deepEqual(mine.files.map((f: { name: string }) => f.name), ["own.md"]);

    // the project named by path or by name is the project's folder, never a copy of it inside itself
    const named = await r.chain("owner", [
      { k: "a", tool: "files_create", input: () => ({ ...note("notes.md"), path: "Projects/Tidewater/Research/notes.md" }) },
      { k: "b", tool: "files_create", input: () => ({ ...note("x.md"), folder: "Tidewater" }) },
    ], undefined, undefined, threadId);
    assert.equal(named["a"]?.ok, true, named["a"]?.text);
    assert.equal(named["b"]?.ok, true, named["b"]?.text);
    const after = await r.must("owner", "files.list", { folder: folderId });
    assert.deepEqual(after.folders.map((f: { name: string }) => f.name), ["Research"]);
    assert.deepEqual(after.files.map((f: { name: string }) => f.name).sort(), ["plan.md", "x.md"]);

    // what the Files screen reads, from the same server: one tree
    const data = createLiveProvider({ call: (cap: string, input: unknown) => r.must("owner", cap, input as Record<string, unknown>) }, maps, { now: () => 0, later: () => () => undefined } as never);
    const front = await loadFront(data);
    assert.deepEqual(front.missing, []);
    const tidewater = front.folders.find((n) => n.name === "Tidewater");
    assert.equal(tidewater?.id, folderId);
    assert.deepEqual((await loadInside(data, folderId)).nodes.map((n) => n.name).sort(), ["Research", "plan.md", "x.md"]);
    const company = await loadInside(data, "company");
    assert.ok(!company.nodes.some((n) => n.name === "Envelopes"), "the product's own machinery is not filed");
    assert.ok(company.nodes.some((n) => n.kind === "list"), "the lists are in Company");
  } finally {
    await r.stop();
  }
});
