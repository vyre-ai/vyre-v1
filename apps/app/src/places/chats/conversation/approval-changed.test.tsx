// A question that changes while its card is open: a press meant for the old words never counts for the new ones, and nothing is kept from a yes that was refused.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { createElement } from "react";
import { find, flush, installDom, mount, press, textOf } from "../../../../../../ui/src/testing/dom.ts";
import { ApprovalCard } from "./approval.tsx";

installDom();

type Any = Record<string, unknown>;
const ask = (digest: string | undefined, data: Any, more: Any = {}) => ({
  task: {
    id: "tsk_1",
    kind: "approve",
    title: "Approve",
    state: "awaiting_approval",
    workingNotes: {},
    ...(digest ? { digest } : {}),
    blocks: [{ type: "doc_excerpt", v: 1, data }],
    actions: [],
    ...more,
  },
});
const file = (digest: string | undefined, text: string) =>
  ask(digest, { act: "approve", cap: "files.write", input: { fileId: "fil_1", content: { text } } });
const mail = (digest: string, text: string, to = "alina@example.test") =>
  ask(digest, {
    act: "send",
    cap: "mail.send",
    holdId: "hld_1",
    input: { to: [{ address: to }], subject: "Terms", text },
  });
const plain = (digest: string, title: string) => ask(digest, { plain: true, text: "" }, { title });
const secret = (digest: string) =>
  ask(digest, { act: "approve", cap: "connections.set_secret", input: { connectionId: "con_1", handle: "#N8n" } });
const LONG = (tail: string): string =>
  Array.from({ length: 60 }, (_, i) => `row ${i} of a long text that is folded on the card`).join("\n") + "\n" + tail;

function defer<T>(): { p: Promise<T>; go: (v: T) => void } {
  let go!: (v: T) => void;
  const p = new Promise<T>((r) => {
    go = r;
  });
  return { p, go };
}
function world(first: unknown) {
  const ears = new Set<() => void>();
  const calls: { cap: string; input: Any }[] = [];
  const w = {
    now: first,
    on: {} as Record<string, (input: Any) => unknown>,
    calls,
    caps: () => calls.map((c) => c.cap),
    yes: () => calls.filter((c) => c.cap === "tasks.act").map((c) => c.input["digest"]),
    change: async (next: unknown) => {
      w.now = next;
      for (const l of [...ears]) l();
      await flush();
      await flush();
    },
  };
  const data = {
    nav: { openBeside: () => undefined },
    threadId: "thr_1",
    changes: {
      subscribe: (l: () => void) => {
        ears.add(l);
        return () => void ears.delete(l);
      },
    },
    call: async (cap: string, input: Any) => {
      calls.push({ cap, input });
      if (w.on[cap]) return w.on[cap]!(input);
      if (cap === "tasks.get") return w.now;
      if (cap === "files.get") return { file: { name: "Plan.docx" } };
      if (cap === "files.read") return { text: "" };
      return {};
    },
  } as never;
  const show = async () => {
    const root = await mount(
      createRoot,
      createElement(ApprovalCard, {
        taskId: "tsk_1",
        agent: "Intake",
        agentId: "agt_1",
        data,
        editor: ({ onChange }) =>
          createElement("button", { "data-testid": "type", onClick: () => onChange("My words") } as never),
      }),
    );
    await flush();
    return root;
  };
  return { ...w, w, show };
}
const refused = (): never => {
  throw new Error("This changed since you read it, so nothing was sent.");
};
const CHANGED = /This changed while you had it open/;

for (const [name, at, allow, read] of [
  ["a file", file, "approval-allow-tsk_1", "approval-read-tsk_1"],
  ["a message", mail, "approval-tsk_1-send", "approval-tsk_1-read"],
  ["a plain question", plain, "approval-yes-tsk_1", "approval-read-tsk_1"],
] as const)
  test(`${name} that changes in front of the person: it says so, and the yes comes back only after they read it`, async () => {
    const { w, show } = world(at("1.a", "first words"));
    const root = await show();
    assert.ok(find(root, allow));
    assert.doesNotMatch(textOf(root), CHANGED);
    await w.change(at("2.b", "second words"));
    assert.match(textOf(root), /second words/);
    assert.doesNotMatch(textOf(root), /first words/);
    assert.match(textOf(root), CHANGED);
    assert.ok(!find(root, allow), "no yes under the finger");
    await press(find(root, read));
    await flush();
    assert.deepEqual(w.yes(), [], "reading is not a yes");
    assert.doesNotMatch(textOf(root), CHANGED);
    await press(find(root, allow));
    await flush();
    assert.deepEqual(w.yes(), ["2.b"]);
  });

test("a change after 'I have read it' asks again, and Deny works all the time", async () => {
  const { w, show } = world(mail("1.a", "first words"));
  const root = await show();
  await w.change(mail("2.b", "second words"));
  await press(find(root, "approval-tsk_1-read"));
  await w.change(mail("3.c", "third words"));
  assert.ok(!find(root, "approval-tsk_1-send"));
  await press(find(root, "approval-tsk_1-drop"));
  await press(find(root, "approval-tsk_1-drop-go"));
  await flush();
  assert.equal(w.calls.find((c) => c.cap === "tasks.act")!.input["action"], "reject");
});

test("no yes and no Always allow until the comparison is read", async () => {
  const { w, show } = world(file("1.a", "new words"));
  const slow = defer<unknown>();
  w.on["files.read"] = () => slow.p;
  const root = await show();
  assert.ok(!find(root, "approval-always-tsk_1"));
  await press(find(root, "approval-allow-tsk_1"));
  await flush();
  assert.deepEqual(w.yes(), []);
  assert.ok(find(root, "approval-deny-tsk_1"));
  slow.go({ text: "old words" });
  await flush();
  assert.match(textOf(find(root, "approval-diff-tsk_1")!), /old words/);
  await press(find(root, "approval-allow-tsk_1"));
  await flush();
  assert.deepEqual(w.yes(), ["1.a"]);
});

test("an older answer that comes in last does not put older words back", async () => {
  const { w, show } = world(file("1.a", "first words"));
  const root = await show();
  const late = defer<unknown>();
  let n = 0;
  w.on["tasks.get"] = () => (n++ === 0 ? late.p : file("3.c", "third words"));
  w.on["tasks.act"] = refused;
  await w.change(null);
  await press(find(root, "approval-allow-tsk_1"));
  await flush();
  assert.match(textOf(root), /third words/);
  w.on["tasks.get"] = () => new Promise(() => undefined);
  late.go(file("2.b", "second words"));
  await flush();
  assert.match(textOf(root), /third words/);
  assert.doesNotMatch(textOf(root), /second words/);
});

for (const [name, at, all] of [
  ["a file", file, "approval-showall-tsk_1"],
  ["a message", mail, "approval-tsk_1-showall"],
] as const)
  test(`${name}: a long text that was opened is folded again when it changes`, async () => {
    const { w, show } = world(at("1.a", LONG("harmless end")));
    const root = await show();
    await press(find(root, all));
    await w.change(at("2.b", LONG("other end")));
    assert.ok(find(root, all), "folded again");
    await press(find(root, all));
    assert.match(textOf(root), /other end/);
    assert.deepEqual(w.yes(), []);
  });

test("Always allow on a question that changed: the refused yes leaves no rule", async () => {
  for (const [at, open, always] of [
    [file, null, "approval-always-tsk_1"],
    [mail, "approval-tsk_1-more", "approval-tsk_1-always"],
  ] as const) {
    const { w, show } = world(at("1.a", "first words"));
    w.on["tasks.act"] = refused;
    const root = await show();
    if (open) await press(find(root, open));
    await press(find(root, always));
    await flush();
    assert.deepEqual(w.yes(), ["1.a"]);
    assert.equal(w.caps().includes("gate.allow.set"), false);
  }
});

test("Always allow whose rule could not be kept says so, and that the yes counted", async () => {
  for (const [at, open, always] of [
    [file, null, "approval-always-tsk_1"],
    [mail, "approval-tsk_1-more", "approval-tsk_1-always"],
  ] as const) {
    const { w, show } = world(at("1.a", "first words"));
    w.on["gate.allow.set"] = () => {
      throw new Error("no");
    };
    const root = await show();
    if (open) await press(find(root, open));
    await press(find(root, always));
    await flush();
    assert.ok(find(root, "approval-done-tsk_1"));
    assert.match(textOf(root), /The rule was not kept/);
  }
});

test("where a key may go is not saved for a question that changed", async () => {
  const { w, show } = world(secret("1.a"));
  w.on["automations.key_hosts.pending_bind"] = () => ({
    found: true,
    items: [{ itemId: "vit_1", handle: "#N8n", name: "n8n key" }],
    hosts: ["a.example.test"],
  });
  w.on["connections.get"] = () => ({ connection: { pendingHosts: ["a.example.test"] } });
  const root = await show();
  w.now = secret("2.b");
  await press(find(root, "approval-allow-tsk_1"));
  await flush();
  await flush();
  assert.equal(w.caps().includes("connections.approve_hosts"), false);
  assert.equal(w.caps().includes("automations.key_hosts.allow"), false);
  assert.deepEqual(w.yes(), []);
  assert.match(textOf(root), CHANGED);
  await press(find(root, "approval-read-tsk_1"));
  await press(find(root, "approval-allow-tsk_1"));
  await flush();
  assert.deepEqual(w.yes(), ["2.b"]);
});

test("a person's own edit needs no second reading; an edit that comes back with another recipient does", async () => {
  for (const [to, again] of [
    ["alina@example.test", false],
    ["someone@else.test", true],
  ] as const) {
    const { w, show } = world(mail("1.a", "Their words"));
    w.on["gate.holds.revise"] = () => {
      w.now = mail("2.b", "My words", to);
      return {};
    };
    const root = await show();
    await press(find(root, "approval-tsk_1-edit"));
    await press(find(root, "type"));
    await press(find(root, "approval-tsk_1-save"));
    await flush();
    await flush();
    assert.match(textOf(root), /My words/);
    assert.equal(CHANGED.test(textOf(root)), again, to);
    assert.equal(find(root, "approval-tsk_1-send") === null, again, to);
  }
});

const toPerson = (digest: string, text: string) =>
  ask(digest, {
    act: "send",
    cap: "mail.send",
    holdId: "hld_1",
    input: { text },
    outward: { channel: "email", to: [{ kind: "person", id: "usr_2", name: "Alina" }], subject: "Terms", body: text },
  });

test("a message: no yes and no Always allow until all it says is read", async () => {
  const { w, show } = world(toPerson("1.a", "first words"));
  const slow = defer<unknown>();
  w.on["settings.public_of"] = () => slow.p;
  const root = await show();
  assert.match(textOf(root), /first words/);
  assert.ok(!find(root, "approval-tsk_1-more"), "no way to Always allow yet");
  // a button that is off has nothing to press, or a press that does nothing: both are a no
  const send = find(root, "approval-tsk_1-send");
  if (send?.props["onClick"]) await press(send);
  await flush();
  assert.deepEqual(w.yes(), []);
  slow.go({ timezone: "Asia/Bangkok" });
  await flush();
  assert.ok(find(root, "approval-tsk_1-more"));
  await press(find(root, "approval-tsk_1-send"));
  await flush();
  assert.deepEqual(w.yes(), ["1.a"]);
});

test("a message: a menu that was open when the words changed offers no Always allow", async () => {
  const { w, show } = world(mail("1.a", "first words"));
  const root = await show();
  await press(find(root, "approval-tsk_1-more"));
  assert.ok(find(root, "approval-tsk_1-always"));
  await w.change(mail("2.b", "second words"));
  assert.ok(!find(root, "approval-tsk_1-always"));
  await press(find(root, "approval-tsk_1-read"));
  assert.ok(find(root, "approval-tsk_1-more"));
});

test("while a new version is still being read the old one stays whole, and a yes is for the old one", async () => {
  const { w, show } = world(file("1.a", "first words"));
  const root = await show();
  const slow = defer<unknown>();
  w.on["files.read"] = () => slow.p;
  await w.change(file("2.b", "second words"));
  assert.match(textOf(root), /first words/);
  assert.doesNotMatch(textOf(root), /second words/);
  await press(find(root, "approval-allow-tsk_1"));
  await flush();
  assert.deepEqual(w.yes(), ["1.a"]);
});

test("a slow reading that was overtaken does not come back on top", async () => {
  const { w, show } = world(file("1.a", "first words"));
  const root = await show();
  const slow = defer<unknown>();
  let n = 0;
  w.on["files.read"] = () => (n++ === 0 ? slow.p : { text: "" });
  await w.change(file("2.b", "second words"));
  // an Allow on the old words is refused, and the card reads the question again
  w.on["tasks.act"] = () => {
    throw { code: "conflict.stale", message: "It changed." };
  };
  w.now = file("3.c", "third words");
  await press(find(root, "approval-allow-tsk_1"));
  await flush();
  await flush();
  assert.match(textOf(root), /third words/);
  slow.go({ text: "" });
  await flush();
  await flush();
  assert.match(textOf(root), /third words/);
  assert.doesNotMatch(textOf(root), /second words/);
});

test("words that change while the card is still being read for the first time: it says so, and there is no yes yet", async () => {
  const { w, show } = world(file("1.a", "First words"));
  const slow = defer<unknown>();
  let n = 0;
  w.on["files.read"] = () => (n++ === 0 ? slow.p : { text: "" });
  const root = await show();
  assert.match(textOf(root), /First words/);
  await w.change(file("2.b", "Other words"));
  slow.go({ text: "" });
  await flush();
  assert.match(textOf(root), /Other words/);
  assert.match(textOf(root), CHANGED);
  assert.equal(find(root, "approval-allow-tsk_1"), null);
});

test("a person's edit of a message whose new recipient they did not read yet does not count as reading it", async () => {
  const { w, show } = world(mail("1.a", "Their words"));
  w.on["gate.holds.revise"] = () => {
    w.now = mail("3.c", "My words", "someone@else.test");
    return {};
  };
  const root = await show();
  await w.change(mail("2.b", "Their words", "someone@else.test"));
  await press(find(root, "approval-tsk_1-edit"));
  await press(find(root, "type"));
  await press(find(root, "approval-tsk_1-save"));
  await flush();
  await flush();
  assert.match(textOf(root), /My words/);
  assert.match(textOf(root), CHANGED);
  assert.equal(find(root, "approval-tsk_1-send"), null);
});

test("an edit that failed: when the agent writes those same words later, they are read first", async () => {
  const { w, show } = world(mail("1.a", "Their words"));
  w.on["gate.holds.revise"] = refused;
  const root = await show();
  await press(find(root, "approval-tsk_1-edit"));
  await press(find(root, "type"));
  await press(find(root, "approval-tsk_1-save"));
  await flush();
  await press(find(root, "approval-tsk_1-cancel"));
  await w.change(mail("2.b", "My words"));
  assert.match(textOf(root), CHANGED);
  assert.equal(find(root, "approval-tsk_1-send"), null);
});
