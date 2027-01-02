// `vyre chat` against a real daemon: a person reads a chat somebody else wrote in, sends from the terminal and sees what comes back, with no control characters from others.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { PassThrough } from "node:stream";
import { boot, seededDir } from "./memory-live-kit.ts";
import { door, join, ok, standIn, vendor, SPACE_KEY } from "./member-key-kit.ts";
import { main } from "../host/src/cli/index.ts";
import { chatInTerminal, plain } from "../host/src/cli/chat.ts";
import { parseArgs } from "../host/src/cli/args.ts";
import { processIo } from "../host/src/cli/io.ts";
import type { CliIo } from "../host/src/cli/io.ts";

test("control characters from other people never reach the terminal", () => {
  assert.equal(plain("a\x1b]0;title\x07b\x9b2Jc\u202ed\r\ne\tf"), "a]0;titleb2Jcd\ne\tf");
});

test("a person lists their chats, reads one, sends a line and sees the answer", { timeout: 120_000 }, async () => {
  const dir = seededDir();
  const d = await boot(dir, standIn, undefined, { vault: undefined } as unknown as Parameters<typeof boot>[3]);
  const stub = await vendor();
  try {
    const ada = await join(d, "ada", undefined, "Member");
    const kim = await join(d, "kim", undefined, "Member");
    await door(d, ada.token, "unlock", ada.personKey);
    await door(d, kim.token, "unlock", kim.personKey);
    const started = await ok(d, ada.token, "chat.start", { kind: "chat", agentIds: [], personId: kim.personId, first: "Are we on for Friday?", idempotencyKey: "cli-start" });
    const threadId = started.thread.threadId as string;

    let out = "";
    let err = "";
    const io: CliIo = { ...processIo(), env: {}, tty: false, out: (t) => void (out += t), err: (t) => void (err += t) };
    const flags = ["--server", d.url, "--token", ada.token];
    assert.equal(await main(["chat", ...flags], io), 0, err);
    assert.match(out, /^\s+1 {2}/m);

    out = "";
    const input = new PassThrough();
    const done = chatInTerminal(io, parseArgs(["chat", threadId, ...flags], new Set()), input);
    const until = async (re: RegExp): Promise<void> => {
      for (let i = 0; i < 200 && !re.test(out); i++) await new Promise((r) => setTimeout(r, 100));
      assert.match(out, re, err);
    };
    await until(/You: Are we on for Friday\?/);
    input.write("Ten o clock works\n");
    await ok(d, kim.token, "chat.post", { threadId, body: "Yes\x1b[2J, see you", idempotencyKey: "cli-kim" });
    await until(/kim.*: Yes\[2J, see you/i);
    assert.ok(!out.includes("\x1b"), "no escape reaches the screen");
    input.end();
    assert.equal(await done, 0, err);
    // an agent with no AI connected: the terminal says so, it does not sit silent
    const agent = ((await ok(d, ada.token, "agents.list", {})).agents as { agentId: string; name: string }[])[0]!;
    const withAgent = (await ok(d, ada.token, "chat.start", { kind: "chat", agentIds: [agent.agentId], idempotencyKey: "cli-agent" })).thread.threadId as string;
    out = "";
    const second = new PassThrough();
    const again = chatInTerminal(io, parseArgs(["chat", withAgent, ...flags], new Set()), second);
    second.write("What can you do?\n");
    await until(/\[Could not answer\. .*AI.*\]/);
    second.end();
    assert.equal(await again, 0, err);
    // the owner connects an AI account: the same question now gets an answer
    await fetch(`${d.url}/local/vault/key/unlock`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${d.token}` }, body: JSON.stringify({ key: Buffer.alloc(32, 3).toString("base64") }) });
    const ep = await ok(d, d.token, "providers.custom_add", { name: "Stub Go", baseUrl: stub.base, apiKey: SPACE_KEY, scope: "mine" });
    await ok(d, d.token, "providers.space_key.set", { providerKey: ep.endpoint.key, apiKey: SPACE_KEY });
    out = "";
    const third = new PassThrough();
    const answered = chatInTerminal(io, parseArgs(["chat", withAgent, ...flags], new Set()), third);
    third.write("And now?\n");
    await until(/: ran for .* on the space key/);
    third.end();
    assert.equal(await answered, 0, err);
    // a question with choices: shown with numbers, answered from the terminal
    const q = await ok(d, ada.token, "chat.question.ask", { threadId: withAgent, prompt: "Which day suits you best?", mode: "single", options: [{ key: "thu", label: "Thursday" }, { key: "fri", label: "Friday" }] });
    out = "";
    const fourth = new PassThrough();
    const choosing = chatInTerminal(io, parseArgs(["chat", withAgent, ...flags], new Set()), fourth);
    await until(/Which day suits you best\?\s+1\. Thursday\s+2\. Friday\s+Answer with \/answer 1/);
    fourth.write("/answer 3\n");
    await until(/That is not one of the choices\./);
    fourth.write("/answer 2\n");
    await until(/Answered\./);
    fourth.end();
    assert.equal(await choosing, 0, err);
    const blocks = (await ok(d, ada.token, "chat.messages.list", { threadId: withAgent })).messages.flatMap((m: { blocks: unknown[] }) => m.blocks) as { id: string; state: string; data: { answer?: unknown } }[];
    const day = blocks.find((b) => b.id === q.blockId)!;
    assert.deepEqual([day.state, day.data.answer], ["done", "fri"]);
    const said = (await ok(d, kim.token, "chat.messages.list", { threadId })).messages.map((m: { body: string }) => m.body);
    assert.ok(said.includes("Ten o clock works"), JSON.stringify(said));
  } finally {
    await d.stop();
    await stub.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
