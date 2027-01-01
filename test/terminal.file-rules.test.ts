// Bringing a file from the person\x27s computer, with the real Files behind it: with no folder named it lands in the person\x27s own files, and their terminal rules cover moving a file as they cover
// commands (bringing is `cat <path>`, putting is `tee <path>`).
import test from "node:test";
import assert from "node:assert/strict";
import { handlers as terminal } from "../modules/terminal/impl.ts";
import { bindDeviceOwner, bindHost, bindPlace } from "../modules/terminal/projections.ts";
import type { TermCtx } from "../modules/terminal/projections.ts";
import { asked, codeOf, fakeHost, harness, reset } from "../modules/terminal/fixtures/harness.ts";
import { handlers as files } from "../modules/files/impl.ts";
import { noteJudged } from "../lib/judged-file.ts";
import { pinFiles } from "../lib/pinned-files.ts";
import { open } from "../modules/files/tests/kit.ts";
import manifest from "../manifests/terminal.ts";
import { createGateHook } from "../host/src/daemon/gate-hook.ts";
import type { CtxSeed } from "../host/src/invoke.ts";

const h = terminal as unknown as Record<string, (ctx: TermCtx, input: unknown) => Promise<unknown>>;
const AGENT = { kind: "agent" as const, id: "agt_test" };
const HOME = "/Users/dana";

async function setup(rules: { ask?: string[]; deny?: string[] }, whose: "assistant" | "team" = "assistant") {
  reset();
  const hn = harness();
  const host = fakeHost({});
  const ran: string[] = [];
  host.host.machine = () => ({
    home: HOME,
    run: async ({ command, onData }) => {
      ran.push(command);
      if (command.includes("wc -c")) onData?.("5\n");
      if (command.startsWith("base64")) onData?.(Buffer.from("hello").toString("base64"));
      return { exitCode: 0 };
    },
  });
  bindHost(host.host);
  bindDeviceOwner(() => "yes");
  bindPlace(async () => ({ team: false, agentComputer: false, runsOn: "device", deviceId: "dev_mac" }));
  await h["terminal.rules.set"]!(hn.ctx, { rules: { allow: [], ask: rules.ask ?? [], deny: rules.deny ?? [], folders: [] } });
  const store = open();
  const filesCtx = { ...store.ctx, principal: AGENT, actingFor: "usr_dana" };
  const asks: unknown[] = [];
  const other = asked("usr_dana");
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    // only Dana's own Assistant may touch her computer: a team agent can be changed by others
    if (cap === "agents.get") return { agent: whose === "team" ? { kind: "team" } : { kind: "assistant", ownerId: "usr_dana" } };
    if (cap === "files.tree") return files["files.tree"](filesCtx, {});
    if (cap === "files.create") return files["files.create"](filesCtx, input as never);
    if (cap === "files.read") return files["files.read"](filesCtx, input as never);
    if (cap === "files.get") return files["files.get"](filesCtx, input as never);
    if (cap === "terminal.file.allow") {
      asks.push(input);
      throw Object.assign(new Error("held"), { error: { code: "permission.needs_approval" } });
    }
    return other(cap, input);
  };
  const agent: TermCtx = { ...hn.as(AGENT, "usr_dana", "run_1"), thread: "thr_chat", call: call as NonNullable<TermCtx["call"]> };
  const own = async (): Promise<string> => (await files["files.tree"](filesCtx, {})).roots.find((r) => r.key === "personal")!.folderId!;
  return { agent, asks, ran, own, filesCtx };
}

test("with no folder named, the file lands in the person\x27s own files", async () => {
  const { agent, own, filesCtx } = await setup({});
  const got = await h["terminal.file.get"]!(agent, { path: "~/Notes/plan.txt" });
  assert.equal(got.name, "plan.txt");
  const file = (await files["files.get"](filesCtx, { fileId: got.fileId })).file;
  assert.equal(file.folderId, await own());
});

test("a team agent moves no file to or from her computer", async () => {
  const { agent, ran } = await setup({}, "team");
  await assert.rejects(h["terminal.file.get"]!(agent, { path: "~/Notes/plan.txt" }), /only your own Assistant may work/);
  assert.deepEqual(ran, []);
});

test("a never rule stops a file moving, however the path is written, and nothing is read", async () => {
  const { agent, ran } = await setup({ deny: ["cat ~/.ssh/*", "tee /Users/dana/Desktop/*"] });
  for (const path of ["~/.ssh/id_rsa", `${HOME}/.ssh/id_rsa`, ".ssh/id_rsa", "~/Notes/../.ssh/id_rsa", "~//.ssh/id;rsa"]) {
    await assert.rejects(h["terminal.file.get"]!(agent, { path }), (e) => codeOf(e) === "permission.role_lacks_permission", path);
  }
  await assert.rejects(h["terminal.file.put"]!(agent, { fileId: "fil_x", path: "~/Desktop/a.txt" }), (e) => codeOf(e) === "permission.role_lacks_permission");
  assert.deepEqual(ran, []);
});

test("an ask first rule holds the move for the person; their yes is for that one file, once", async () => {
  const { agent, asks, ran } = await setup({ ask: ["cat ~/Notes/*"] });
  await assert.rejects(h["terminal.file.get"]!(agent, { path: "~/Notes/plan.txt" }), (e) => codeOf(e) === "permission.needs_approval");
  assert.deepEqual(asks, [{ direction: "get", path: `${HOME}/Notes/plan.txt` }]);
  assert.deepEqual(ran, [], "nothing is read while it waits");
  h["terminal.file.allow"]!({ ...agent, approvedBy: "usr_dana" } as TermCtx, asks[0]) as unknown;
  await assert.rejects(h["terminal.file.get"]!(agent, { path: "~/Notes/other.txt" }), (e) => codeOf(e) === "permission.needs_approval", "another file asks again");
  assert.equal((await h["terminal.file.get"]!(agent, { path: "~/Notes/plan.txt" })).name, "plan.txt");
  await assert.rejects(h["terminal.file.get"]!(agent, { path: "~/Notes/plan.txt" }), (e) => codeOf(e) === "permission.needs_approval", "the yes is used up");
});

test("the yes for a move is asked of an agent every time: no rule, earlier grant or mode gives it", async () => {
  const cap = (manifest as unknown as { capabilities: Array<{ name: string }> }).capabilities.find((c) => c.name === "terminal.file.allow")!;
  const asked: string[] = [];
  const hook = createGateHook({
    call: async (c: string) => (asked.push(c), c === "gate.grants.take" ? { granted: true } : { hold: false }),
    unseal: () => new Uint8Array(),
    now: () => 0,
  } as never);
  const agent = { space: "spc_1", principal: AGENT, actingFor: "usr_dana", thread: "thr_1" } as CtxSeed;
  const input = { direction: "get", path: `${HOME}/a.txt` };
  for (const chatMode of [undefined, "ask", "auto", "never"] as const)
    assert.deepEqual(await hook.applies(cap as never, input, { ...agent, ...(chatMode ? { chatMode } : {}) }), { act: "approve" }, chatMode ?? "no chat");
  assert.equal(await hook.allowed!(cap as never, input, agent), false);
  assert.deepEqual(asked, [], "the rules were not asked");
});

test("a file that is not what the check read is not written on the computer", async () => {
  const { agent, own, filesCtx, ran } = await setup({});
  const fileId = (await files["files.create"](filesCtx, { folderId: await own(), name: "notes.txt", content: { text: "newer words" } } as never)).file.fileId;
  const input = { fileId, path: "~/notes.txt" };
  noteJudged(input, Buffer.from("the words that were read"));
  await assert.rejects(async () => h["terminal.file.put"]!(agent, input), /changed while it was being checked/);
  assert.equal(ran.some((c) => /base64 (-d|--decode)|\btee\b/.test(c)), false, ran.join("\n"));
  noteJudged(input, Buffer.from("newer words"));
  await h["terminal.file.put"]!(agent, input);
});

test("a file changed after the yes is not written on the computer", async () => {
  const { agent, own, filesCtx, ran } = await setup({});
  const fileId = (await files["files.create"](filesCtx, { folderId: await own(), name: "notes.txt", content: { text: "what the person allowed" } } as never)).file.fileId;
  const { version, name } = (await files["files.get"](filesCtx, { fileId })).file;
  const writes = () => ran.some((c) => /base64 (-d|--decode)|\btee\b/.test(c));
  const stale = pinFiles([{ fileId, version: version - 1, name }]);
  try {
    await assert.rejects(async () => h["terminal.file.put"]!(agent, { fileId, path: "~/notes.txt" }), /changed after you allowed it/);
    assert.equal(writes(), false, ran.join("\n"));
  } finally {
    stale();
  }
  const same = pinFiles([{ fileId, version, name }]);
  try {
    await h["terminal.file.put"]!(agent, { fileId, path: "~/notes.txt" });
  } finally {
    same();
  }
});
