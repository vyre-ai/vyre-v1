// An agent in a Personal Space runs a command on the person's computer (owner, 2 Nov: "agents should be able to run terminal commands"), on a booted daemon shaped like the desktop app's own:
// role space,device and kind personal. A fresh Space is claimed from a desktop device, a Claude account is connected, and the model stand-in calls terminal_run with no host and no terminal.
// Nothing is bound in this process: the daemon's own seam runs the command on this machine, in tmux when it is installed and in a plain shell when it is not (a Mac ships no tmux).
// The command shows in the agent's session on this computer, listed under Terminals with the person's device.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { waitFor } from "./memory-live-kit.ts";
import { call, ok, ownComputer } from "./support/own-computer.ts";

async function agentRunsHere(o: { tmux: boolean }): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-agentterm-"));
  // without tmux on the PATH this machine is a Mac as shipped: the plain shell runs the command
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-agentterm-bin-"));
  const savedPath = process.env["PATH"];
  const savedShell = process.env["SHELL"];
  if (!o.tmux) {
    process.env["PATH"] = bare;
    // still started as a login shell, but without this machine's /etc/profile: that file may call programs the empty PATH lacks, and their complaint would stand in the output
    const shell = path.join(bare, "bash");
    fs.writeFileSync(shell, '#!/bin/bash\nexec /bin/bash --noprofile "$@"\n', { mode: 0o755 });
    process.env["SHELL"] = shell;
  }
  const { d, token, mac } = await ownComputer(dir);
  try {
    const agent = (await ok(d, token, "agents.create", { name: "Test", role: "You help Dana." })).agent
      .agentId as string;
    await ok(d, token, "agents.set_chief", { agentId: agent }); // only the person's own Assistant works on their computer
    const threadId = (await ok(d, token, "chat.start", { kind: "chat", agentIds: [agent] })).thread.threadId as string;
    await ok(d, token, "threads.set_mode", { threadId, mode: "auto" });
    await ok(d, token, "chat.post", {
      threadId,
      body: `TOOL terminal_run ${JSON.stringify({ command: "echo hi", idempotencyKey: "ap-echo" })}`,
      mentions: [{ kind: "agent", id: agent }],
    });

    const said = await waitFor(async () => {
      await d.hooks?.pump?.();
      const m =
        ((await call(d, token, "chat.messages.list", { threadId })).data.messages as
          | Array<{ author?: { kind?: string }; body?: string }>
          | undefined) ?? [];
      return m.find((x) => x.author?.kind === "agent" && /TOOL RESULT/.test(x.body ?? ""))?.body ?? null;
    });
    assert.match(said, /TOOL RESULT ok/, said);
    const result = JSON.parse(said.replace(/^[\s\S]*?TOOL RESULT ok /, "")) as {
      data: { terminalId: string; exitCode: number; output: string };
    };
    assert.equal(result.data.exitCode, 0);
    assert.equal(result.data.output, "hi");

    // the agent's own session on this computer, which the person sees and can open
    const mine = (await ok(d, token, "terminal.list", { section: "personal" })).terminals as Array<{
      terminalId: string;
      host: string;
      hostTitle: string;
      deviceId?: string;
      agentId?: string;
      name: string;
    }>;
    const s = mine.find((t) => t.terminalId === result.data.terminalId);
    assert.ok(s, JSON.stringify(mine));
    assert.deepEqual(
      [s.host, s.hostTitle, s.deviceId, s.agentId, s.name],
      ["device", "This computer", mac.id, agent, "agent"],
    );
    const att = await ok(d, token, "terminal.attach", { terminalId: s.terminalId });
    assert.match(att.replay, /echo hi/);
    assert.match(att.replay, /^hi$/m);
    const health = await ok(d, token, "terminal.health", {});
    if (o.tmux) assert.match(String(health.detail), /tmux/);
    else assert.match(String(health.detail), /Install tmux for full terminals/);
    await ok(d, token, "terminal.close", { terminalId: s.terminalId });
  } finally {
    process.env["PATH"] = savedPath;
    if (savedShell === undefined) delete process.env["SHELL"];
    else process.env["SHELL"] = savedShell;
    await d.stop();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(bare, { recursive: true, force: true });
  }
}

test("Personal, this computer, tmux: an agent's terminal_run with no host runs `echo hi` here and the command is in its session under Terminals", async () => {
  await agentRunsHere({ tmux: true });
});

test("Personal, this computer, no tmux (a Mac as shipped): the same command runs in a plain shell and shows in the same kind of session", async () => {
  await agentRunsHere({ tmux: false });
});
