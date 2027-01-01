// A person asks their agent to open a file beside the chat: it stands there on their screen, and the agent is told "opened" only because the screen said so.
// Real server, real browser, a stand-in AI that does exactly what the message says; the setup is walk-kit.ts.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { newOwner } from "./walk-kit.ts";

const FAKE_CLI = fileURLToPath(new URL("../host/tests/fixtures/fake-cli-driver/fake-cli.mjs", import.meta.url));
const cli = { command: { claude: [process.execPath, FAKE_CLI, "claude"] }, programRead: [path.dirname(FAKE_CLI)] };

for (const size of [{ width: 1440, height: 900 }, { width: 420, height: 900 }]) {
  test(`asked to open a file beside the chat, the agent opens it on this screen and says so only then, at ${size.width} wide`, { timeout: 200_000 }, async (t) => {
    await newOwner(t, { size, cli }, async ({ page, origin, ask, shot }) => {
      await page.goto(`${origin}/v2`);
      const root = (await ask<{ roots: Array<{ folderId?: string }> }>("files.tree", {})).roots.find((r) => r.folderId)!.folderId!;
      const file = (await ask<{ file: { fileId: string } }>("files.create", { folderId: root, name: "plan.md", content: { text: "Call Dana on Friday." }, idempotencyKey: "ob-1" })).file.fileId;
      const agent = (await ask<{ agents: Array<{ agentId: string }> }>("agents.list", {})).agents[0]!.agentId;
      const thread = (await ask<{ threadId?: string; thread?: { threadId: string } }>("threads.main", { agentId: agent, idempotencyKey: "ob-0" }));
      const threadId = thread.threadId ?? thread.thread!.threadId;
      await page.getByText("Bring in your files").filter({ visible: true }).first().waitFor();
      await shot(`beside-${size.width}-0-home`);
      const box = page.locator("textarea, [contenteditable=true]").filter({ visible: true }).last();
      await box.fill(`tool open_tab ${JSON.stringify({  threadId, targetType: "file", targetId: file, title: "plan.md" })}`);
      await box.press("Enter");
      await page.getByText("Call Dana on Friday.").filter({ visible: true }).first().waitFor({ timeout: 40_000 });
      await shot(`beside-${size.width}-1-open`);
      await page.getByText(/"opened": ?true/).filter({ visible: true }).first().waitFor({ timeout: 20_000 });
      await shot(`beside-${size.width}-2-said`);
      // a narrow window shows one side at a time; the wide one has both, so the agent is asked there to put it away again
      if (size.width < 900) return;
      // the tool is one an agent looks up first, so the stand-in does that too
      await box.fill(`tool tool_search ${JSON.stringify({ query: "beside" })}`);
      await box.press("Enter");
      await page.getByText(/tool_?search answered/).filter({ visible: true }).first().waitFor({ timeout: 40_000 });
      await box.fill(`tool beside ${JSON.stringify({ threadId, close: file })}`);
      await box.press("Enter");
      await page.getByText("Call Dana on Friday.").filter({ visible: true }).first().waitFor({ state: "hidden", timeout: 40_000 });
      await page.getByText(/"closed": ?true/).filter({ visible: true }).first().waitFor({ timeout: 20_000 });
      await shot(`beside-${size.width}-3-closed`);
    });
  });
}

test("a task opened beside the chat with no name given is called by its own name in the line", { timeout: 200_000 }, async (t) => {
  await newOwner(t, { size: { width: 1440, height: 900 }, cli }, async ({ page, origin, ask, shot }) => {
    await page.goto(`${origin}/v2`);
    const agent = (await ask<{ agents: Array<{ agentId: string }> }>("agents.list", {})).agents[0]!.agentId;
    const task = (await ask<{ task: { id: string } }>("tasks.create", { kind: "work", title: "Call the baker", assigned: { kind: "agent", id: agent }, idempotencyKey: "name-1" })).task.id;
    const thread = await ask<{ threadId?: string; thread?: { threadId: string } }>("threads.main", { agentId: agent, idempotencyKey: "name-0" });
    const threadId = thread.threadId ?? thread.thread!.threadId;
    await page.getByText("Bring in your files").filter({ visible: true }).first().waitFor();
    const box = page.locator("textarea, [contenteditable=true]").filter({ visible: true }).last();
    await box.fill(`tool open_tab ${JSON.stringify({ threadId, targetType: "task", targetId: task })}`);
    await box.press("Enter");
    await page.getByText("Opened Call the baker").filter({ visible: true }).first().waitFor({ timeout: 40_000 });
    await shot("opened-name-1440");
  });
});
