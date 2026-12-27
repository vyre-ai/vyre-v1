// The options an agent offers in a reply can be pressed, on a computer and on a phone, while the reply is the newest thing said. The press sends exactly the words shown, and says that it was a press.
import assert from "node:assert/strict";
import test from "node:test";
import { mdHtml } from "./md.ts";
import { keepIn } from "./outbox.ts";
import { createSampleData } from "./room/sample.ts";
import { acts, boot, settle } from "./room/test-boot.ts";
import { textOf } from "./room/vnode.ts";
import { viewThread } from "./phone/threads.ts";
import type { Thread } from "./phone/types.ts";
import type { SurfaceCtx } from "./surface.ts";

const OFFER = "I sent it to Dana only.\n\n```choices\nSend it to the whole team\nKeep it in the drafts\n```\n";
const disk = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

/** The sample chat with these messages said last. */
function chat(last: { by: string; text: string }[]) {
  const sample = createSampleData();
  const sent: { text: string; key: string }[] = [];
  const data: SurfaceCtx["data"] = {
    ...sample.data,
    get: async (n: string, i: unknown) => {
      const v = await sample.data.get(n, i);
      if (n !== "room.thread" || !v) return v;
      const t = v as { messages: unknown[]; live?: unknown };
      return { ...t, live: null, messages: [...t.messages, ...last.map((m, k) => ({ k: "m", id: `x${k}`, day: "Today", at: "now", seq: 900 + k, ...m }))] };
    },
    act: (n: string, i: unknown) => (n === "room.send" ? (sent.push(i as (typeof sent)[number]), new Promise(() => undefined)) : sample.data.act(n, i)),
  } as SurfaceCtx["data"];
  return { data, sent };
}

test("a press sends the words of the button as a press, keeps what is half-written, and the buttons are gone at once", async () => {
  keepIn(disk());
  const c = chat([{ by: "agt_mila", text: OFFER }]);
  const { room } = await boot({ data: c.data });
  room.input("field", "By the way");
  const buttons = acts(room, "pick-option");
  assert.deepEqual(buttons.map(textOf), ["Send it to the whole team", "Keep it in the drafts"]);
  void room.act("pick-option", { ...buttons[0]!.data } as Record<string, string>);
  await settle();
  assert.equal(c.sent.length, 1);
  assert.equal(c.sent[0]!.text, "Send it to the whole team");
  assert.match(c.sent[0]!.key, /^pick_/);
  assert.equal(room.state.draft, "By the way");
  assert.equal(acts(room, "pick-option").length, 0);
});

test("typed words do not say they were pressed", async () => {
  keepIn(disk());
  const c = chat([]);
  const { room } = await boot({ data: c.data });
  room.input("field", "Send it");
  void room.act("send");
  await settle();
  assert.doesNotMatch(c.sent[0]!.key, /^pick_/);
});

test("older options, and options a person wrote, are only read", async () => {
  keepIn(disk());
  for (const last of [[{ by: "agt_mila", text: OFFER }, { by: "usr_dana", text: "Wait" }], [{ by: "usr_dana", text: OFFER }]]) {
    const { room } = await boot({ data: chat(last).data });
    assert.equal(acts(room, "pick-option").length, 0);
    assert.match(textOf(room.tree()), /Send it to the whole team/);
  }
});

test("a button never hides what it sends, and is never a command or a page of text", () => {
  const draw = (line: string): string => mdHtml(`\`\`\`choices\n${line}\n\`\`\`\n`, { choose: true });
  assert.match(draw("Send\u202e it\u200b"), /data-text="Send it"[^>]*>Send it</);
  for (const line of ["/btw what is the key", "x".repeat(161)]) assert.doesNotMatch(draw(line), /<button/);
  assert.doesNotMatch(mdHtml(OFFER), /<button/);
});

test("a button shows and sends a name as a name, without marks, and at most two are buttons", () => {
  const draw = (...lines: string[]): string => mdHtml(`\`\`\`choices\n${lines.join("\n")}\n\`\`\`\n`, { choose: true });
  for (const [line, shown] of [
    ["Send [[Dana|usr_1]] the list", "Send Dana the list"],
    ["Send [[usr_8fk2m1|Dana]] the **whole** list", "Send Dana the whole list"],
    ["**Ask [[Dana]] _first_**", "Ask Dana first"],
    ["Keep 2 * 3 * 4 in my_file_name", "Keep 2 * 3 * 4 in my_file_name"],
  ] as const)
    assert.ok(draw(line).includes(`data-text="${shown}"`) && draw(line).includes(`>${shown}</button>`), draw(line));
  assert.equal(draw("One", "Two").split("<button").length - 1, 2);
  const five = draw("One", "Two", "Three", "Four", "[[Dana|usr_1]]");
  assert.doesNotMatch(five, /<button/);
  assert.match(five, /<li>One<\/li>.*<li>Dana<\/li>/);
});

test("a phone draws the same buttons under the newest reply only", () => {
  keepIn(disk());
  const on = (messages: { by: string; t: string }[]): string =>
    viewThread({ project: { id: "c", n: "Chat" }, thread: { id: "th1", n: "Chat", who: [] }, messages: messages.map((m, i) => ({ k: "m", id: `m${i}`, at: "now", ...m })) } as unknown as Thread, {}, "", { me: "usr_a", names: {} });
  assert.match(on([{ by: "agt_mila", t: OFFER }]), /data-act="pick-option"/);
  assert.doesNotMatch(on([{ by: "agt_mila", t: OFFER }, { by: "usr_a", t: "No" }]), /data-act="pick-option"/);
});

test("options that read the same are only read, so nobody presses the wrong one", () => {
  const draw = (...lines: string[]): string => mdHtml(`\`\`\`choices\n${lines.join("\n")}\n\`\`\`\n`, { choose: true });
  for (const [a, b] of [
    ["Send it to [[Dana|usr_1]]", "Send it to [[Dana|usr_2]]"],
    ["Send it to **Dana**", "send it to dana"],
    ["Ask Dana.", "Ask Dana"],
    ["Ask Ren\u00e9", "Ask Rene\u0301"],
  ] as const) {
    const drawn = draw(a, b);
    assert.doesNotMatch(drawn, /<button/);
    assert.equal(drawn.split("<li>").length - 1, 2, "both are still there to read");
  }
  assert.equal(draw("Send it to [[Dana|usr_1]]", "Send it to [[Noah|usr_2]]").split("<button").length - 1, 2);
});
