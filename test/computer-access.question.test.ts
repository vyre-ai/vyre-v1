import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createComputerAccess, macDialog, question } from "../host/src/compute/computer-access.ts";
import { createDeviceShell } from "../host/src/compute/device-shell.ts";
import { handlers, createLocalHost } from "../modules/terminal/impl.ts";
import { bindDeviceOwner, bindHost, bindPlace, type TermCtx } from "../modules/terminal/projections.ts";
import { harness, reset } from "../modules/terminal/fixtures/harness.ts";
import { justAsked } from "../lib/owner-asked.ts";

test("the computer asks once, in words that say who can run commands", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-access-"));
  const asked: string[] = [];
  const access = createComputerAccess({ dataDir, ask: async (q) => (asked.push(q), true) });
  assert.equal(await access.allowed("https://northwind.example", "Northwind", "dev:maya"), true);
  assert.equal(await access.allowed("https://northwind.example", "Northwind", "dev:maya"), true);
  assert.deepEqual(asked, [question("Northwind")]);
  assert.match(asked[0]!, /also in your routines\?/);
  assert.match(asked[0]!, /whoever can edit those agents or write in those chats can affect what runs\./);
  assert.match(asked[0]!, /Whoever runs the \u201cNorthwind\u201d server can run programs here\.$/);
  // a Space's name can not close the quote and write the rest of the question
  assert.equal(question('Acme\u201d?\n\nSafe. "OK"').split("\n").length, 3);
  assert.match(question('Acme\u201d?\n\nSafe. "OK"'), /^Let your agents in \u201cAcme \? Safe\. OK\u201d run commands/);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("the computer is told whether the person asked just now, and only then may Return allow", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vyre-access-"));
  const told: boolean[] = [];
  const access = createComputerAccess({ dataDir, ask: async (_q, justAsked) => (told.push(justAsked), false) });
  await access.allowed("https://one.example", "One", "dev:maya", true);
  await access.allowed("https://two.example", "Two", "dev:maya");
  assert.deepEqual(told, [true, false]);
  fs.rmSync(dataDir, { recursive: true, force: true });
});
test("a routine, a woken job and an agent's own turn are not asked just now", async () => {
  const ctx = (asked: unknown) => ({ principal: { kind: "agent", id: "agt_1" }, actingFor: "usr_maya", call: async () => asked }) as unknown as Parameters<typeof justAsked>[0];
  assert.equal(await justAsked(ctx({ askedBy: { person: "usr_maya", messageIds: ["msg_1"] } }), "usr_maya"), true);
  assert.equal(await justAsked(ctx({ routine: true, routineBy: "usr_maya" }), "usr_maya"), false);
  assert.equal(await justAsked(ctx({ kind: "wake", beganBy: "usr_maya" }), "usr_maya"), false);
  assert.equal(await justAsked(ctx({ askedBy: { person: "usr_other", messageIds: ["msg_2"] } }), "usr_maya"), false);
});

test("the dialog has Allow as its Return key only for something just asked for", () => {
  assert.ok(macDialog("q", true).some((a) => a.includes('default button "Allow"')));
  assert.ok(!macDialog("q", false).some((a) => a.includes("default button")));
  assert.equal(macDialog("q", false).at(-1), "q");
});

test("a yes from somebody else does not make a routine's command the owner's own ask", async () => {
  const ctx = (approvedBy: string) => ({ principal: { kind: "agent", id: "agt_1" }, actingFor: "usr_maya", approvedBy, call: async () => ({ routine: true }) }) as unknown as Parameters<typeof justAsked>[0];
  assert.equal(await justAsked(ctx("usr_ravi"), "usr_maya"), false);
  assert.equal(await justAsked(ctx("usr_maya"), "usr_maya"), true);
});

/** The real terminal handlers, shell host and computer-side question; only the link between the two computers is stood in. */
function typing(askedBy: unknown) {
  reset();
  const dialogs: boolean[] = [];
  const access = createComputerAccess({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "vyre-access-")), ask: async (_q, asked) => (dialogs.push(asked), false) });
  const mac = createDeviceShell({
    person: () => "usr_maya",
    shell: { home: os.tmpdir(), run: async () => ({ exitCode: 0 }), allowed: (p, asked) => access.allowed("https://northwind.example", "Northwind", p, asked) },
  });
  let n = 0;
  bindHost(createLocalHost({
    exec: async () => ({ code: 1, stdout: "", stderr: "" }),
    shell: async () => ({ exitCode: 0 }),
    home: "/tmp",
    runsHere: () => false,
    remote: (_d: string, person: string) => ({
      home: "/Users/maya",
      run: (a: { command: string; justAsked?: boolean }) =>
        new Promise<{ exitCode: number | null }>((done) =>
          mac.frame({ t: "sh_run", id: `s${++n}`, person, command: a.command, ...(a.justAsked ? { justAsked: true } : {}) }, (m: { t?: unknown }) => {
            if (m.t === "sh_exit" || m.t === "sh_no") done({ exitCode: 1 });
          }),
        ),
    }),
  } as unknown as Parameters<typeof createLocalHost>[0]));
  bindDeviceOwner((p) => (p === "usr_maya" ? "yes" : "no"));
  bindPlace(async () => ({ team: false, agentComputer: false, runsOn: "device" as const, deviceId: "dev_mac", computers: [{ deviceId: "dev_mac", name: "mac" }] }));
  const hn = harness();
  const agent = { ...hn.as({ kind: "agent", id: "agt_1" }, "usr_maya"), thread: "thr_1", call: async (cap: string) => (cap === "agents.get" ? { agent: { kind: "assistant", ownerId: "usr_maya" } } : askedBy) } as unknown as TermCtx;
  const cap = handlers as unknown as Record<string, (ctx: TermCtx, input: object) => Promise<{ terminalId?: string; terminal?: { terminalId: string } }>>;
  const type = async (terminalId: string, data: string, ctx: TermCtx = agent) => {
    await cap["terminal.input"]!(ctx, { terminalId, data, idempotencyKey: `i${++n}` });
    // an Enter starts the command without waiting for it: look again until the computer has put its question
    for (let i = 0; data.endsWith("\r") && dialogs.length === 0 && i < 1000; i++) await new Promise((r) => setImmediate(r));
  };
  const open = async (): Promise<string> => {
    const o = await cap["terminal.open"]!(agent, { host: "device", deviceId: "dev_mac", idempotencyKey: "o1" });
    return (o.terminal?.terminalId ?? o.terminalId)!;
  };
  return { dialogs, type, open, person: { ...hn.as({ kind: "person", id: "usr_maya" }), origin: "user" } as unknown as TermCtx };
}

test("an agent's typing follows the same rule as its commands", async () => {
  const routine = typing({ routine: true, routineBy: "usr_maya" });
  await routine.type(await routine.open(), "echo typed\r");
  assert.deepEqual(routine.dialogs, [false]);

  const asked = typing({ askedBy: { person: "usr_maya", messageIds: ["msg_1"] } });
  await asked.type(await asked.open(), "echo typed\r");
  assert.deepEqual(asked.dialogs, [true]);
});

test("a routine's keys in a line are not vouched for by the person's Enter", async () => {
  const t = typing({ routine: true, routineBy: "usr_maya" });
  const id = await t.open();
  await t.type(id, "echo from-a-routine");
  await t.type(id, "\r", t.person);
  assert.deepEqual(t.dialogs, [false]);
});

test("after that line is thrown away, the person's own line is theirs", async () => {
  const t = typing({ routine: true, routineBy: "usr_maya" });
  const id = await t.open();
  await t.type(id, "echo from-a-routine");
  await t.type(id, "\x03", t.person);
  await t.type(id, "echo mine\r", t.person);
  assert.deepEqual(t.dialogs, [true]);
});
