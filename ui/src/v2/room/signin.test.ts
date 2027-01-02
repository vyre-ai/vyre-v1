// An agent asks a person to sign in: the card says where, opens the place, and only who may take over gets the button.
import test from "node:test";
import assert from "node:assert/strict";
import { questionMessage } from "./question.ts";
import { handBack, liveLine, signinView, takeOver } from "./signin.ts";
import { messagesOf } from "./live.ts";
import { maps } from "./signin-live.ts";
import type { CardState } from "./view.ts";
import type { VNode } from "./vnode.ts";

const block = (card: Record<string, unknown>, state = "waiting") => ({ id: "b1", state, data: { prompt: "Sign in to Example", mode: "single", options: [{ key: "done", label: "Done, I signed in" }, { key: "cannot", label: "I can't sign in" }], card } });
const ask = (card: Record<string, unknown>) => questionMessage(block(card), { id: "m1", day: "", at: "" }, "cy");
const browser = { kind: "signin", surface: "browser", agentId: "cy", site: "example.com" };

const words = (n: unknown): string => (typeof n === "string" ? n : n && typeof n === "object" ? ((n as { children?: unknown[] }).children ?? []).map(words).join(" ") : "");
const acts = (n: unknown): string[] => {
  if (!n || typeof n !== "object") return [];
  const v = n as VNode & { children?: unknown[]; act?: string };
  return [...(v.act ? [v.act + (v.data?.["key"] ? ":" + v.data["key"] : "")] : []), ...(v.children ?? []).flatMap(acts)];
};
const view = (a: ReturnType<typeof ask>, who?: unknown) => signinView({ signin: who ? { [a.id]: who } : {} } as unknown as CardState, a, a.q!.signin!, null);

test("a sign-in question knows where the sign-in is", () => {
  assert.deepEqual(ask(browser).q?.signin, { surface: "browser", agentId: "cy", site: "example.com" });
  assert.equal(ask({ kind: "other" }).q?.signin, undefined);
});

test("whoever may take over is offered Open browser and can say they can't", () => {
  const n = view(ask(browser), { s: "may" });
  assert.deepEqual(acts(n), ["signopen", "qpick:cannot"]);
  assert.match(words(n), /Open browser/);
  assert.doesNotMatch(words(n), /Done, I signed in/);
});

test("a terminal sign-in offers Open terminal", () => {
  assert.match(words(view(ask({ kind: "signin", surface: "terminal", agentId: "cy", terminalId: "t1" }), { s: "may" })), /Open terminal/);
});

test("somebody who may not take over sees who the agent waits for and no button", () => {
  const n = view(ask(browser), { s: "wait", for: "Olivia" });
  assert.deepEqual(acts(n), []);
  assert.match(words(n), /Waiting for Olivia to sign in/);
});

test("no button before it is known who may", () => {
  assert.deepEqual(acts(view(ask(browser))), []);
});

const fake = () => {
  const done: [string, unknown][] = [];
  return { done, data: { act: async (name: string, input: unknown) => void done.push([name, input]) } as never };
};

test("opening takes the browser over, and Done hands it back before the agent is told", async () => {
  const f = fake();
  const s = ask(browser).q!.signin!;
  await takeOver(f.data, s);
  await handBack(f.data, s, { thread: "th", block: "b1" }, "done");
  assert.deepEqual(f.done, [
    ["room.signin.take", { agentId: "cy" }],
    ["room.signin.give", { agentId: "cy" }],
    ["room.answer.question", { thread: "th", block: "b1", keys: ["done"] }],
  ]);
});

test("a terminal is taken over by its own name", async () => {
  const f = fake();
  await takeOver(f.data, { surface: "terminal", agentId: "cy", terminalId: "t1" });
  assert.deepEqual(f.done, [["room.signin.term.take", { terminalId: "t1" }]]);
});

test("a terminal take-over gives back the lease its keys are typed against", async () => {
  const data = { act: async () => ({ lease: "L7", nextSeq: 3 }) } as never;
  assert.deepEqual(await takeOver(data, { surface: "terminal", agentId: "cy", terminalId: "t1" }), { lease: "L7", nextSeq: 3 });
});

test("a password line is typed as keys of this take-over, which the server refuses to anyone who no longer holds it", () => {
  const m = maps.act!["room.signin.input"]!;
  assert.equal(m.cap, "terminal.keys");
  assert.deepEqual(m.input!({ terminalId: "t1", lease: "L7", seq: 3, line: "hunter2" }), { terminalId: "t1", lease: "L7", seq: 3, keys: [{ text: "hunter2" }, { key: "Enter" }] });
});

test("controls that are no longer held are not handed back", async () => {
  const f = fake();
  await handBack(f.data, ask(browser).q!.signin!, { thread: "th", block: "b1" }, "done", false);
  assert.deepEqual(f.done, [["room.answer.question", { thread: "th", block: "b1", keys: ["done"] }]]);
});

test("closing hands the browser back and answers nothing", async () => {
  const f = fake();
  await handBack(f.data, ask(browser).q!.signin!, { thread: "th", block: "b1" });
  assert.deepEqual(f.done, [["room.signin.give", { agentId: "cy" }]]);
});

const who = async (input: Record<string, unknown>, answers: Record<string, unknown>) => {
  const g = maps.get!["room.signin.who"]!;
  const call = async (cap: string) => {
    const a = answers[cap];
    if (a === undefined) throw new Error("no " + cap);
    return a;
  };
  return g.out!(await call(g.cap).catch(() => ({})), input, undefined as never, call as never);
};

test("who may take over a browser: its owner and the admins", async () => {
  const i = { agentId: "cy", surface: "browser", me: "me", names: { olivia: "Olivia" } };
  assert.deepEqual(await who(i, { "agents.share_class": { ownerId: "olivia" }, "computers.browser.profiles": { profiles: [{ agentId: "cy", access: "admin" }] } }), { s: "may" });
  assert.deepEqual(await who(i, { "agents.share_class": { ownerId: "olivia" }, "computers.browser.profiles": { profiles: [] } }), { s: "wait", for: "Olivia" });
});

test("a sign-in in a person's own space is that person's alone", async () => {
  assert.deepEqual(await who({ agentId: "cy", surface: "browser", me: "me", names: {}, signer: "me" }, { "agents.share_class": {} }), { s: "may" });
});

test("a terminal that is not this person's to enter is not offered", async () => {
  const i = { agentId: "cy", surface: "terminal", terminalId: "t1", me: "me", names: { olivia: "Olivia" } };
  assert.deepEqual(await who(i, { "agents.share_class": { ownerId: "olivia" }, "terminal.get": { terminal: { elsewhere: true } } }), { s: "wait", for: "Olivia" });
});

const picture = (data: Record<string, unknown>) => messagesOf({ messageId: "m2", kind: "agent", author: { kind: "agent", id: "cy" }, body: "", createdAt: 1, blocks: [{ id: "b2", type: "browser_screenshot", data }] } as never)[0]!;

test("the line about a live browser picture leads to that browser, for who may take it over", () => {
  const m = picture({ live: true, agentId: "cy", caption: "Price list" });
  assert.equal(m.k === "line" && m.live, "cy");
  const line = (who?: unknown) => liveLine({ signin: who ? { [m.id]: who } : {} } as unknown as CardState, m as never);
  assert.deepEqual(acts(line({ s: "may" })), ["looklive"]);
  assert.match(words(line({ s: "may" })), /Open browser/);
  assert.deepEqual(acts(line({ s: "wait", for: "Olivia" })), []);
  assert.deepEqual(acts(line()), []);
});

test("an old picture is only a line", () => {
  const m = picture({ agentId: "cy", caption: "Price list" });
  assert.equal(m.k === "line" && m.live, undefined);
});

test("the browser step\x27s picture stands small under its line, and opens the file", () => {
  const m = { k: "line" as const, id: "m:b", day: "", at: "", text: "Opened httpbin.org/forms/post", live: "cy", shot: { fileId: "fil_a", src: "data:image/png;base64,AA==" } };
  assert.deepEqual(acts(liveLine({} as CardState, m)), ["open-file"]);
  assert.deepEqual(acts(liveLine({} as CardState, { ...m, shot: { fileId: "fil_a" } })), []);
});
