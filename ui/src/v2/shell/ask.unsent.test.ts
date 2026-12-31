// A sentence typed in the Home bar that a reload cut off, before there was even a chat for it, still goes out: once, with the same key.
import assert from "node:assert/strict";
import test from "node:test";
import { unsent, keepIn } from "../outbox.ts";
import type { App } from "./app.ts";
import { installAsk } from "./ask.ts";
import { newNav } from "./nav.ts";

test("after a reload the sentence goes out as a new question, with the key it had", async () => {
  const m = new Map<string, string>([["vyre.unsent", JSON.stringify([{ key: "the-same-try", me: "usr_a", thread: "", text: "Draft the Friday email", at: 1000 }])]]);
  keepIn({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) });
  const made: unknown[] = [];
  const answers: Record<string, unknown> = { "session.me": { id: "usr_a", name: "Ada" }, "shell.assistant": { agentId: "agt_a", name: "Mira" } };
  const act = async (a: string, i: unknown): Promise<unknown> => (made.push([a, i]), { sent: true, reason: "", agentId: "agt_a", name: "Mira", threadId: "th_1" });
  const app = { asked: { shown: () => null }, ctx: { now: () => 2000, data: { act } }, get: async (q: string) => answers[q] ?? null, field: {} } as unknown as App;
  installAsk(app);
  for (let i = 0; i < 50; i++) await Promise.resolve();
  assert.deepEqual(made, [
    ["shell.home.say", { text: "Draft the Friday email", key: "the-same-try" }],
  ]);
  assert.deepEqual(unsent("th_1", "usr_a"), []);
  assert.deepEqual(unsent("", "usr_a"), []);
});

test("a browser that cannot keep it leaves the sentence in the Home bar until it is in the chat", async () => {
  keepIn(null);
  let answer = (): void => undefined;
  const went = { sent: true, reason: "", agentId: "agt_a", name: "Mira", threadId: "th_1" };
  const act = async (): Promise<unknown> => new Promise((r) => (answer = () => r(went)));
  const field = { value: "" };
  const notes: string[] = [];
  const sg = { querySelector: () => null, insertAdjacentHTML: (_w: string, html: string) => void notes.push(html) };
  const answers: Record<string, unknown> = { "session.me": { id: "usr_a" }, "shell.assistant": { agentId: "agt_a", name: "Mira" }, "shell.accounts": { count: 1 } };
  const app = { asked: { shown: () => null }, ctx: { now: () => 2000, data: { act } }, get: async (q: string) => answers[q] ?? null, field, sg, S: { stage: { panes: [], focus: null } }, nav: newNav(), go: () => undefined } as unknown as App;
  installAsk(app);
  const going = app.ask("Draft the Friday email");
  for (let i = 0; i < 50; i++) await Promise.resolve();
  assert.equal(field.value, "Draft the Friday email");
  assert.match(notes.join(""), /keep this/);
  answer();
  await going;
  assert.equal(field.value, "");
});

test('a sentence written with no line is still in the Home bar after a reload', async () => {
  const m = new Map<string, string>();
  const disk = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  keepIn(disk);
  let line = true;
  const get = async (q: string): Promise<unknown> => { if (q === 'session.me') return { id: 'usr_a' }; if (!line) throw new Error('offline'); return null; };
  const sg = { querySelector: () => null, insertAdjacentHTML: () => undefined };
  const boot = (field: { value: string }): App => {
    const app = { asked: { shown: () => null }, ctx: { now: () => 2000, data: { act: async () => assert.fail('nothing can be sent') } }, get, field, sg, S: { stage: { panes: [], focus: null } }, nav: newNav(), go: () => undefined } as unknown as App;
    installAsk(app);
    return app;
  };
  const first = boot({ value: '' });
  for (let i = 0; i < 20; i++) await Promise.resolve();
  line = false;
  await first.ask('Draft the Friday email');
  keepIn(disk);
  const field = { value: '' };
  boot(field);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  assert.equal(field.value, 'Draft the Friday email');
});

test("a first sentence goes with no question asked before it, and a refusal keeps the words where they never leave by themselves", async () => {
  const m = new Map<string, string>();
  keepIn({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) });
  const asked: string[] = [];
  const get = async (q: string): Promise<unknown> => (asked.push(q), q === "session.me" ? { id: "usr_new" } : null);
  const act = async (a: string): Promise<unknown> => (asked.push(a), { sent: false, reason: "no_account", agentId: "agt_a", name: "Mira", threadId: "th_1" });
  const field = { value: "" };
  const sg = { querySelector: () => null, insertAdjacentHTML: () => undefined };
  const app = { asked: { shown: () => null }, ctx: { now: () => 2000, data: { act } }, get, field, sg, S: { stage: { panes: [], focus: null } }, nav: newNav(), go: () => undefined, renderStage: () => undefined } as unknown as App;
  installAsk(app);
  await app.ask("Draft the Friday email");
  assert.deepEqual(asked.filter((q) => q !== "session.me"), ["shell.home.say"]);
  assert.equal(field.value, "Draft the Friday email");
  assert.deepEqual(unsent("", "usr_new"), [], "nothing is left to go by itself");
});
