// The needs-you cards: what the live list says about each question, and what the panel draws. No browser.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import { asksOf, maps } from "./live.ts";
import { trayHtml } from "./panels.ts";
import { knowFaces } from "../faces/shapes.ts";
import type { Ask } from "./types.ts";

function world(caps: Record<string, (i: unknown) => unknown>) {
  const calls: Array<{ cap: string; input: unknown }> = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push({ cap, input });
    const f = caps[cap];
    if (!f) throw new Error("no such capability: " + cap);
    return f(input);
  };
  return { p: createLiveProvider({ call }, maps, createTestClock()), calls };
}

const MIN = 60_000;
const q = (id: string, more: Record<string, unknown> = {}) => ({ task: { id, kind: "answer", title: `Question ${id}`, createdBy: "agt_mira", createdAt: 100 * MIN, actions: [{ key: "answer" }, { key: "dismiss" }], ...more } });

test("a card says who is asking, how long that has waited, and in which project; what nobody knows is left out", () => {
  const [a, b] = asksOf({ items: [q("t1", { workingNotes: { "goal.id": "g1" } }), q("t2", { createdBy: "usr_ana", createdAt: undefined })] });
  assert.deepEqual([a!.by, a!.since, a!.project], ["agt_mira", 100 * MIN, "g1"]);
  assert.deepEqual([b!.by, b!.since], [undefined, undefined], "a person is not an agent, and no time is no line");
});

test("the most urgent stands first, then the one that waited longest", () => {
  const got = asksOf({ items: [q("new", { createdAt: 130 * MIN }), q("old", { createdAt: 10 * MIN }), q("urgent", { priority: "urgent", createdAt: 139 * MIN })] });
  assert.deepEqual(got.map((a) => a.id), ["urgent", "old", "new"]);
  assert.equal(got[0]!.urgent, true);
});

test("an agent's choices are on the card, and pressing one sends that choice; Not now dismisses the question", async () => {
  const blocks = [{ type: "question", v: 1, data: { prompt: "Which?", mode: "single", options: [{ key: "a", label: "Send to all" }, { key: "b", label: "Ten first" }] } }];
  const w = world({ "tasks.act": () => ({}), "tasks.needs_you": () => ({ items: [q("t1", { blocks })] }) });
  const [ask] = (await w.p.get("shell.asks")) as Ask[];
  assert.deepEqual(ask!.choices, [{ key: "a", label: "Send to all" }, { key: "b", label: "Ten first" }]);
  assert.equal(ask!.no?.key, "dismiss");
  await w.p.act("shell.approve", { ask: "t1", key: "answer", pick: "b" });
  assert.deepEqual(w.calls.find((x) => x.cap === "tasks.act")?.input, { taskId: "t1", action: "answer", answer: { keys: ["b"] } });
});

test("a held email has one line that opens: who it goes to, the subject and the words", () => {
  const to = [{ kind: "address", address: "a@x.test" }, { kind: "address", address: "b@x.test" }];
  const blocks = [{ type: "mail_draft", v: 1, data: { outward: { channel: "email", to, subject: "Demo", body: "Hello there" } } }];
  const [mail] = asksOf({ items: [q("t1", { kind: "approve", blocks })] });
  assert.deepEqual(mail!.goes, { line: "The email that would go out, to 2 people", to: "a@x.test, b@x.test", subject: "Demo", body: "Hello there" });
});

test("the panel draws it: who is blocked and for how long, both buttons one size, the choices to press", () => {
  knowFaces([{ agentId: "agt_mira", name: "Mira" }]);
  const html = trayHtml({ asks: asksOf({ items: [q("t1", { kind: "approve" })] }), projects: [], dark: false, away: false, now: 140 * MIN });
  assert.ok(html.includes("Blocking Mira, 40 min"), html);
  assert.equal(html.match(/class="btn [^"]*big2"/g)?.length, 2);
  const blocks = [{ type: "question", v: 1, data: { mode: "single", options: [{ key: "a", label: "Send to all" }] } }];
  const asked = trayHtml({ asks: asksOf({ items: [q("t2", { blocks })] }), projects: [], dark: false, away: false, now: 140 * MIN });
  assert.ok(asked.includes('data-pick="a"><b>Send to all</b>'), asked);
  assert.match(asked, /data-pick="" disabled>Approve</, "nothing is picked for the person");
  const after = trayHtml({ asks: asksOf({ items: [q("t2", { blocks })] }), projects: [], dark: false, away: false, picked: { t2: "a" } });
  assert.match(after, /aria-checked="true"[^>]*data-pick="a"/);
  assert.match(after, /data-act="approve" data-ask="t2" data-pick="a">Approve</);
});
