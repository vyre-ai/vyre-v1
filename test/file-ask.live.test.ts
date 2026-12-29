// Asking about a file on its own page, the whole way: the message goes into the person own chat with the agent with the file attached, the agent saves the file, and the server says it was that agent.
// The page shows Keep or Undo only for a version saved by the agent that was asked, so this is what the whole thing hangs on.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boot, call, connect, makeAgent, post, seededDir } from "./support/live.ts";

const FAKE_CLI = fileURLToPath(new URL("../host/tests/fixtures/fake-cli-driver/fake-cli.mjs", import.meta.url));
const cli = { command: { claude: [process.execPath, FAKE_CLI, "claude"] }, programRead: [path.dirname(FAKE_CLI)] };

test("an agent asked about a person\u0027s own file is told which file it is, and its save is told as its own", { timeout: 200_000 }, async () => {
  const d = await boot(seededDir(), null, { engineCli: cli });
  try {
    await connect(d);
    let k = 0;
    const c = (cap: string, input: Record<string, unknown>) => call(d, cap, { idempotencyKey: `fa-${++k}`, ...input });
    const ann = await makeAgent(d, "Ann");
    const tree = await c("files.tree", {});
    const roots = tree.data.roots as Array<{ key: string; folderId?: string }>;
    console.log("ROOTS", roots.map((r) => r.key).join(" "));
    const root = roots.find((r) => r.folderId)!.folderId!;
    const made = await c("files.create", { folderId: root, name: "plan.md", content: { text: "Call Dana on Friday." } });
    const f = made.data.file.fileId as string;
    const main = (await c("threads.main", { agentId: ann })).data;
    const thread = (main.threadId ?? main.thread?.threadId) as string;
    const seen = await post(d, thread, ann, "rawecho", "fa-echo", { attachments: [f] });
    console.log("PROMPT HAS ID", seen.includes(f), seen.slice(-1200));
    const said = await post(d, thread, ann, `About the file "plan.md":\ntool files_write ${JSON.stringify({ fileId: f, content: { text: "Call Dana on Monday." } })}`, "fa-write", { attachments: [f] });
    console.log("SAID", said.slice(0, 500));
    const vers = (await c("files.versions", { fileId: f })).data.versions as Array<{ n: number; by: string }>;
    console.log("VERSIONS", JSON.stringify(vers), "ANN", ann);
    assert.equal([...vers].sort((a, b) => b.n - a.n)[0]!.by, ann);
  } finally {
    await d.stop();
  }
});
