// The canvas model (spec 3.7, 2.12): the layout of triggers, steps, Paths, Parallel and Loop; the lane a run took; the local check that mirrors automations.validate; the edits.
import { rawIdsIn } from "../../../../../../lib/id-shapes.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {
  CARD_H,
  CARD_W,
  GAP_Y,
  addAfter,
  addInto,
  addTrigger,
  blankStep,
  check,
  clampZoom,
  describeTrigger,
  duplicateStep,
  fitScale,
  joinOf,
  kindOfKey,
  layout,
  moveStep,
  neighbour,
  removeStep,
  removeTrigger,
  runStates,
  sortedIssues,
  subtitleOf,
  successors,
  titleOfKey,
  updateStep,
} from "./model.ts";
import type { Definition, Issue } from "./model.ts";
import { LEAD_FOLLOW_UP } from "../sidebar/sample.ts";

const linear = (): Definition => ({
  triggers: [{ key: "schedule", config: { cron: "0 9 * * *", timezone: "UTC", missed: "skip" } }],
  start: ["a"],
  nodes: [
    { id: "a", key: "records.find", input: { type: "person" }, next: ["b"] },
    { id: "b", key: "send_email", input: { to: "x@y.z", mailboxId: "mbx_main" }, next: ["c"] },
    { id: "c", key: "stop", input: {} },
  ],
});

/** Three paths that come back together: a, then paths p with three lanes, then z. */
const threePaths = (): Definition => ({
  triggers: [{ key: "record_change" }],
  start: ["a"],
  nodes: [
    { id: "a", key: "records.find", input: { type: "lead" }, next: ["p"] },
    {
      id: "p",
      key: "paths",
      input: {},
      branches: [
        { label: "Hot", to: "h", when: "lead.score > 80" },
        { label: "Warm", to: "w", when: "lead.score > 40" },
        { label: "Otherwise", to: "z" },
      ],
    },
    { id: "h", key: "create_task", input: { title: "Call now" }, next: ["z"] },
    { id: "w", key: "send_email", input: { to: "lead" }, next: ["z"] },
    { id: "z", key: "post_message", input: { channelId: "#sales" } },
  ],
});

const byId = <T extends { id: string }>(xs: readonly T[], id: string): T => {
  const x = xs.find((c) => c.id === id);
  assert.ok(x, `card ${id}`);
  return x;
};

test("step keys map to their kinds and the successors follow branches before next", () => {
  assert.deepEqual(
    ["paths", "if", "parallel", "loop", "wait", "wait_stage", "approval", "stop", "ai", "send_email"].map(kindOfKey),
    ["paths", "paths", "parallel", "loop", "wait", "wait", "approval", "stop", "ai", "plain"],
  );
  const d = threePaths();
  assert.deepEqual(successors(d.nodes[1]!), ["h", "w", "z"]);
  assert.deepEqual(successors(d.nodes[0]!), ["p"]);
  assert.equal(
    joinOf(new Map(d.nodes.map((n) => [n.id, n])), d.nodes[1]!),
    "z",
    "the lanes come back together at the first step all of them reach",
  );
});

test("a straight Automation stacks its cards under the trigger with a connector between each", () => {
  const l = layout(linear());
  assert.deepEqual(
    l.cards.map((c) => c.id),
    ["trigger", "a", "b", "c"],
  );
  const [t, a, b] = [byId(l.cards, "trigger"), byId(l.cards, "a"), byId(l.cards, "b")];
  assert.equal(a.y, t.y + t.h + GAP_Y);
  assert.equal(b.y, a.y + CARD_H + GAP_Y);
  assert.equal(a.x, b.x, "one column");
  assert.equal(a.w, CARD_W);
  const vertical = l.segs.filter((s) => s.x1 === s.x2);
  assert.equal(vertical.length, 3, "trigger to a, a to b, b to c");
  assert.deepEqual(l.order, ["trigger", "a", "b", "c"]);
});

test("the trigger card grows with each trigger and shows all of them", () => {
  const one = layout(linear());
  const two = layout(addTrigger(linear(), "webhook"));
  assert.equal(byId(two.cards, "trigger").h, byId(one.cards, "trigger").h + 54);
  assert.equal(byId(two.cards, "a").y, byId(one.cards, "a").y + 54, "the first step moves down with it");
});

test("Paths with three lanes lay out side by side, label each lane and rejoin at the step they share", () => {
  const l = layout(threePaths());
  const [h, w, z, p] = [byId(l.cards, "h"), byId(l.cards, "w"), byId(l.cards, "z"), byId(l.cards, "p")];
  assert.ok(h.x < w.x, "lanes run left to right in the order of the branches");
  assert.equal(h.y, w.y, "the first two lanes start on the same row");
  assert.ok(z.y > h.y + CARD_H, "the shared step sits under every lane");
  assert.ok(Math.abs(z.x + z.w / 2 - (p.x + p.w / 2)) < 1, "and under the Paths step");
  assert.deepEqual(
    l.chips.map((c) => c.text),
    ["If lead.score > 80", "If lead.score > 40", "Otherwise"],
  );
  assert.deepEqual(
    l.chips.map((c) => c.kind),
    ["if", "if", "otherwise"],
  );
  assert.ok(l.chips[0]!.mono && !l.chips[2]!.mono, "conditions are code, Otherwise is a word");
});

test("an empty lane that goes straight to the join still draws its label and a connector", () => {
  const l = layout(threePaths());
  const other = l.chips.find((c) => c.text === "Otherwise")!;
  assert.ok(
    l.segs.some((s) => s.x1 === other.x && s.x2 === other.x && s.y1 >= other.y),
    "a line drops from the Otherwise label",
  );
});

test("lanes that never meet end on their own and nothing is drawn after them", () => {
  const d = layout(LEAD_FOLLOW_UP);
  const ids = d.cards.map((c) => c.id);
  for (const id of ["find", "draft", "mobile", "text", "wait", "replied", "task", "nudge", "email"])
    assert.ok(ids.includes(id), id);
  assert.equal(new Set(ids).size, ids.length, "every card once");
  const [text, email] = [byId(d.cards, "text"), byId(d.cards, "email")];
  assert.ok(text.x < email.x, "the Text lane is left of Otherwise");
  assert.ok(byId(d.cards, "task").x < byId(d.cards, "nudge").x, "the nested Paths fan out under the Text lane");
});

test("a Loop draws its label and a frame round its body, then carries on after it", () => {
  const d: Definition = {
    triggers: [{ key: "schedule" }],
    start: ["f"],
    nodes: [
      { id: "f", key: "loop", input: { items: "x" }, branches: [{ label: "Each", to: "in" }], next: ["after"] },
      { id: "in", key: "send_email", input: { to: "a" } },
      { id: "after", key: "stop", input: {} },
    ],
  };
  const l = layout(d);
  assert.equal(l.frames.length, 1);
  const [inside, after, frame] = [byId(l.cards, "in"), byId(l.cards, "after"), l.frames[0]!];
  assert.ok(inside.x >= frame.x && inside.x + inside.w <= frame.x + frame.w, "the body sits inside the frame");
  assert.ok(after.y > inside.y, "the step after the loop is below the body");
  assert.ok(l.chips.some((c) => c.kind === "each"));
});

test("steps nothing leads to stay visible beside the canvas", () => {
  const d = linear();
  d.nodes.push({ id: "lost", key: "send_sms", input: { to: "1" } });
  const l = layout(d);
  const lost = byId(l.cards, "lost");
  assert.ok(lost.x > byId(l.cards, "a").x + CARD_W, "to the right of the main column");
  assert.ok(check(d).some((i) => i.nodeId === "lost" && /not connected/.test(i.message)));
});

test("a run lights the lane it took and leaves the others dim", () => {
  const states = runStates([
    { nodeId: "find", status: "done" },
    { nodeId: "mobile", status: "done" },
    { nodeId: "email", status: "failed" },
    { nodeId: "text", status: "skipped" },
  ]);
  const l = layout(LEAD_FOLLOW_UP, { run: states });
  assert.equal(byId(l.cards, "email").state, "failed");
  assert.equal(byId(l.cards, "text").state, "skipped");
  assert.equal(byId(l.cards, "draft").state, undefined, "a step the run never reached has no state");
  assert.ok(
    l.segs.some((s) => s.lit),
    "some connector is lit",
  );
});

test("the local check names what is missing, in words, against the step", () => {
  const d = threePaths();
  d.nodes[2]!.input = {};
  d.nodes[1]!.branches![0]!.when = "";
  const out = sortedIssues(check(d));
  assert.ok(
    out.every((i, n) => n === 0 || out[n - 1]!.severity !== "warning" || i.severity === "warning"),
    "errors come first",
  );
  assert.ok(
    out.some((i) => i.nodeId === "h" && /needs a title/.test(i.message)),
    "Create a task needs a title",
  );
  assert.ok(
    check({ triggers: [{ key: "manual" }], nodes: [{ id: "m", key: "send_email", input: { to: "a@b.c" } }] }).some(
      (i) => /needs a mailbox/.test(i.message),
    ),
  );
  assert.ok(
    check({ triggers: [{ key: "manual" }], nodes: [{ id: "s", key: "send_sms", input: { to: "+1" } }] }).some((i) =>
      /needs a number/.test(i.message),
    ),
  );
  assert.ok(out.some((i) => i.nodeId === "p" && /needs its condition/.test(i.message)));
  assert.ok(check({ triggers: [], nodes: [] }).some((i) => /Add a trigger/.test(i.message)));
  assert.ok(
    check({ triggers: [{ key: "webhook" }], nodes: [] }, "personal").some((i) => /Team Space/.test(i.message)),
    "a webhook needs a Team Space",
  );
});

test("a Space AI step needs a shared key and a backup, a Personal one needs neither, a route needs a step, and a loop in the lanes is an error", () => {
  const d: Definition = {
    triggers: [{ key: "manual" }],
    start: ["x"],
    nodes: [
      { id: "x", key: "ai", input: {}, next: ["y"] },
      { id: "y", key: "send_email", input: { to: "a" }, next: ["x"], onError: { mode: "route" } },
    ],
  };
  const out = check(d);
  assert.ok(
    out.some(
      (i) =>
        i.nodeId === "x" &&
        i.severity === "error" &&
        /Space automation needs a key shared with the Space/.test(i.message),
    ),
  );
  assert.ok(
    !check(d, "personal").some((i) => i.nodeId === "x" && /key/.test(i.message)),
    "a Personal AI step runs on its owner's own account",
  );
  assert.ok(out.some((i) => i.nodeId === "y" && /choose the step an error goes to/.test(i.message)));
  assert.ok(out.some((i) => /never end/.test(i.message)));
  d.nodes[0]!.ai = { keyId: "k1" };
  assert.ok(check(d).some((i) => i.nodeId === "x" && /backup key/.test(i.message)));
});

test("a paths step needs at least one path and only the last may be Otherwise", () => {
  const d = threePaths();
  d.nodes[1]!.branches = [
    { label: "Otherwise", to: "z" },
    { label: "Hot", to: "h", when: "x" },
  ];
  assert.ok(check(d).some((i) => i.nodeId === "p" && /only the last path can be Otherwise/.test(i.message)));
  d.nodes[1]!.branches = [];
  assert.ok(check(d).some((i) => i.nodeId === "p" && /has no paths/.test(i.message)));
});

test("card text: the title falls back to the step's name and the second line says what it does", () => {
  const l = layout(LEAD_FOLLOW_UP, {
    keyName: (id) => ({ key_claude: "Your Claude sign-in", key_nw_openai: "Northwind OpenAI key" })[id] ?? id,
  });
  assert.equal(
    byId(l.cards, "draft").sub,
    "Write a short, warm first hello. Your Claude sign-in, then Northwind OpenAI key",
  );
  assert.equal(byId(l.cards, "mobile").sub, "1 path and Otherwise, first match wins");
  assert.equal(byId(l.cards, "wait").sub, "They reply by text, up to 1 day");
  assert.equal(subtitleOf({ id: "s", key: "stop", input: {} }), "The run ends here");
  assert.equal(subtitleOf({ id: "s", key: "ai", input: {} }), "Write what the AI should do");
  assert.equal(subtitleOf({ id: "s", key: "ai", input: { prompt: "Summarise\nthe note" } }), "Summarise the note");
  assert.equal(
    subtitleOf({ id: "h", key: "http_request", input: { method: "GET", url: "https://api.example.com/v1/items" } }),
    "GET api.example.com/v1/items",
  );
  assert.equal(
    subtitleOf({ id: "h", key: "http_request", input: { method: "POST", url: "https://api.example.com/orders" } }),
    "POST api.example.com/orders",
  );
  assert.equal(
    subtitleOf({
      id: "h",
      key: "http_request",
      askBeforeSending: true,
      input: { method: "POST", url: "https://api.example.com/orders" },
    } as never),
    "POST api.example.com/orders, asks before sending",
  );
  assert.equal(subtitleOf({ id: "h", key: "http_request", input: {} }), "Name the address to call");
  assert.equal(
    subtitleOf({ id: "c", key: "code", input: { source: "// note\nreturn input.n + 1;" } }),
    "Runs 1 line of code, no network",
  );
  assert.equal(
    subtitleOf({ id: "c", key: "code", input: { source: "return 1", hosts: ["a.example.com", "b.example.com"] } }),
    "Runs 1 line of code, reaches a.example.com, b.example.com",
  );
  assert.equal(
    subtitleOf({
      id: "m",
      key: "send_email",
      input: { to: ["ada@example.com"], subject: "Hello", message: { version: 2 } },
    }),
    "Email ada@example.com: Hello, template v2",
  );
  assert.equal(subtitleOf({ id: "t", key: "send_sms", input: { to: "+1555", body: "Hi" } }), "Text +1555, 1 segment");
  assert.equal(
    subtitleOf({ id: "c", key: "connector_request", input: { connector: "acme", action: "ping" } }),
    "acme · ping",
  );
  assert.equal(titleOfKey("google.gmail.list_messages"), "Google · List Gmail messages");
  assert.ok(
    check({ triggers: [{ key: "manual" }], nodes: [{ id: "g", key: "google.gmail.list_messages", input: {} }] }).some(
      (i) => /needs a connection/.test(i.message),
    ),
  );
  assert.ok(
    check({ triggers: [{ key: "manual" }], nodes: [{ id: "c", key: "connector_request", input: {} }] }).some((i) =>
      /needs a connector/.test(i.message),
    ),
  );
  assert.equal(
    describeTrigger({ key: "record_change", filter: { type: "lead", where: "Source is Meta" } }),
    "A lead changes, only when Source is Meta",
  );
  assert.equal(
    describeTrigger({ key: "record_change", filter: { where: "Source is Meta" } }),
    "Not set up",
    "a record trigger with no type is not set up",
  );
  assert.equal(describeTrigger({ key: "form_submit" }), "Any form is submitted");
});

test("adding a step after another keeps the chain: what followed now follows the new step", () => {
  const { def, id } = addAfter(linear(), "a", "send_sms");
  assert.deepEqual(
    def.nodes.map((n) => n.id),
    ["a", id, "b", "c"],
  );
  assert.deepEqual(def.nodes.find((n) => n.id === "a")!.next, [id]);
  assert.deepEqual(def.nodes.find((n) => n.id === id)!.next, ["b"]);
  const first = addAfter(linear(), null, "wait");
  assert.deepEqual(first.def.start, [first.id]);
  assert.deepEqual(first.def.nodes[0]!.next, ["a"]);
  assert.equal(linear().nodes.length, 3, "the input is never changed");
});

test("a new Paths step arrives with a path and an Otherwise, and takes what followed into its first lane", () => {
  const { def, id } = addAfter(linear(), "a", "paths");
  const p = def.nodes.find((n) => n.id === id)!;
  assert.deepEqual(
    p.branches!.map((b) => b.label),
    ["Path 1", "Otherwise"],
  );
  assert.equal(p.branches![0]!.to, "b");
  assert.equal(check(def).filter((i) => i.nodeId !== id).length, 0, "nothing else is left unconnected");
  const par = blankStep(linear(), "parallel")[0]!;
  assert.equal(par.branches!.length, 2);
});

test("adding into a lane starts it, and into a lane that has steps puts the new step first", () => {
  const empty = addInto(addAfter(linear(), "a", "parallel").def, "parallel_4", "send_sms", 1);
  const par = empty.def.nodes.find((n) => n.id === "parallel_4")!;
  assert.equal(par.branches![1]!.to, empty.id);
  const filled = addInto(threePaths(), "p", "wait", 0);
  assert.equal(filled.def.nodes.find((n) => n.id === "p")!.branches![0]!.to, filled.id);
  assert.deepEqual(filled.def.nodes.find((n) => n.id === filled.id)!.next, ["h"], "the old first step follows it");
});

test("removing a step reconnects what pointed at it, in a lane and at the start", () => {
  const d = removeStep(threePaths(), "h");
  assert.equal(
    d.nodes.find((n) => n.id === "p")!.branches![0]!.to,
    "z",
    "the lane now goes to what the removed step led to",
  );
  const first = removeStep(linear(), "a");
  assert.deepEqual(first.start, ["b"]);
  assert.throws(() => removeStep(linear(), "nope"), /no such step/);
  assert.equal(check(first).filter((i) => i.severity === "error" && /leads to a step/.test(i.message)).length, 0);
});

test("moving a step swaps it with its neighbour and keeps the chain whole", () => {
  const down = moveStep(linear(), "a", 1);
  assert.deepEqual(down.start, ["b"]);
  assert.deepEqual(down.nodes.find((n) => n.id === "b")!.next, ["a"]);
  assert.deepEqual(down.nodes.find((n) => n.id === "a")!.next, ["c"]);
  const up = moveStep(linear(), "b", -1);
  assert.deepEqual(up.start, ["b"]);
  assert.equal(check(up).filter((i) => /not connected|leads back/.test(i.message)).length, 0);
  assert.deepEqual(moveStep(linear(), "a", -1), linear(), "the first step cannot move up");
});

test("updating a step changes its fields and never its id or kind; a blank name goes back to the default", () => {
  const d = updateStep(linear(), "a", { title: "Find them", input: { type: "lead" } });
  assert.equal(d.nodes[0]!.title, "Find them");
  assert.equal(updateStep(d, "a", { title: " " }).nodes[0]!.title, undefined);
  assert.throws(() => updateStep(linear(), "nope", {}), /no such step/);
});

test("duplicating copies the fields, names the copy and puts it right after the original", () => {
  const src = updateStep(linear(), "a", { title: "Find them" });
  const { def, id } = duplicateStep(src, "a");
  const copy = def.nodes.find((n) => n.id === id)!;
  assert.equal(copy.title, "Find them copy");
  assert.deepEqual(copy.input, { type: "person" });
  assert.deepEqual(def.nodes.find((n) => n.id === "a")!.next, [id]);
});

test("triggers add and remove without touching the steps", () => {
  const d = addTrigger(linear(), "webhook");
  assert.deepEqual(
    d.triggers.map((t) => t.key),
    ["schedule", "webhook"],
  );
  assert.deepEqual(
    removeTrigger(d, 0).triggers.map((t) => t.key),
    ["webhook"],
  );
  assert.equal(d.nodes.length, 3);
});

test("arrow keys walk the cards: down and up along the order, left and right along a row", () => {
  const l = layout(threePaths());
  assert.equal(neighbour(l, "trigger", "down"), "a");
  assert.equal(neighbour(l, "a", "up"), "trigger");
  assert.equal(neighbour(l, "trigger", "up"), null);
  assert.equal(neighbour(l, "h", "right"), "w");
  assert.equal(neighbour(l, "w", "left"), "h");
  assert.equal(neighbour(l, "h", "left"), null);
});

test("zoom stays between 30 and 200 percent and Fit never magnifies", () => {
  assert.equal(clampZoom(0.1), 0.3);
  assert.equal(clampZoom(3), 2);
  assert.equal(clampZoom(1.04), 1.04);
  const l = layout(linear());
  assert.equal(fitScale(l, 4000, 4000), 1);
  assert.ok(fitScale(l, 200, 4000) < 1);
  assert.equal(fitScale(l, 10, 10), 0.3);
});

test("the HTTP request, Run code and AI steps are checked while they are built", () => {
  const nodes = (n: Definition["nodes"][number]): Definition => ({ triggers: [{ key: "manual" }], nodes: [n] });
  const msgs = (d: Definition, kind: "personal" | "space" = "personal"): string[] =>
    check(d, kind)
      .filter((i) => i.severity === "error")
      .map((i) => i.message);
  assert.deepEqual(msgs(nodes({ id: "h", key: "http_request", input: {} })), ["HTTP request needs the address"]);
  assert.deepEqual(
    msgs(nodes({ id: "h", key: "http_request", input: { method: "GET", url: "http://api.example.com" } })),
    ["HTTP request: the address must start with https://"],
  );
  assert.deepEqual(
    msgs(nodes({ id: "h", key: "http_request", input: { method: "GET", url: "{{ trigger.url }}" } })),
    [],
    "a template is checked when it runs",
  );
  const auth = (a: object) =>
    msgs(nodes({ id: "h", key: "http_request", input: { method: "GET", url: "https://a.example.com", auth: a } }));
  assert.deepEqual(auth({ kind: "bearer", handle: "" }), ["HTTP request: pick the Vault key to sign the request with"]);
  assert.deepEqual(auth({ kind: "basic", handle: "#K" }), ["HTTP request: basic sign-in needs a user name"]);
  assert.deepEqual(auth({ kind: "header", handle: "#K" }), ["HTTP request: name the header the key goes in"]);
  assert.deepEqual(auth({ kind: "bearer", handle: "#K" }), []);
  assert.deepEqual(msgs(nodes({ id: "c", key: "code", input: {} })), ["Run code needs the code"]);
  assert.deepEqual(msgs(nodes({ id: "a", key: "ai", input: {} })), ["AI step needs what to ask"]);
});

test("a new HTTP request step starts as a GET and a new Run code step with starter code, so the form opens with a choice made", () => {
  const base: Definition = { triggers: [{ key: "manual" }], nodes: [] };
  const http = addAfter(base, null, "http_request");
  assert.deepEqual(http.def.nodes[0]!.input, { method: "GET" });
  const code = addAfter(base, null, "code");
  assert.equal(code.def.nodes[0]!.input["language"], "javascript");
  assert.match(String(code.def.nodes[0]!.input["source"]), /return \{ ok: true \};/);
  assert.deepEqual(addAfter(base, null, "ai").def.nodes[0]!.input, {});
});

test("a schedule trigger reads in words, and a cron line it does not know is left as it is", async () => {
  const { cronWords, describeTrigger } = await import("./model.ts");
  assert.equal(cronWords("0 9 * * 1"), "Every Monday at 9:00");
  assert.equal(cronWords("30 8 * * *"), "Every day at 8:30");
  assert.equal(cronWords("*/15 * * * *"), "Every 15 minutes");
  assert.equal(cronWords("0 * * * *"), "Every hour");
  assert.equal(cronWords("0 9 1 * *"), "On day 1 of each month at 9:00");
  assert.equal(cronWords("5 4 * 2 *"), null);
  assert.equal(
    describeTrigger({ key: "schedule", config: { cron: "0 9 * * 1", timezone: "UTC", missed: "skip" } } as never),
    "Every Monday at 09:00, UTC",
  );
});

test("only an Automation with a Run by hand trigger offers Run now", async () => {
  const { startsByHand } = await import("./model.ts");
  assert.equal(startsByHand({ triggers: [{ key: "manual" }], nodes: [] } as never), true);
  assert.equal(startsByHand({ triggers: [{ key: "schedule" }], nodes: [] } as never), false);
});

test("a Space AI step with no account of its own is fine when the automation has one or Automatic has an account kept for automations; otherwise it is still asked for one", () => {
  const d: Definition = {
    triggers: [{ key: "manual" }],
    start: ["x"],
    nodes: [{ id: "x", key: "ai", input: { prompt: "Hi" } }],
  };
  const asks = (issues: Issue[]): boolean =>
    issues.some((i) => i.nodeId === "x" && /needs a key shared with the Space/.test(i.message));
  assert.equal(asks(check(d)), true, "nothing known: still asked");
  assert.equal(asks(check(d, "space", { automatic: false })), true);
  assert.equal(
    asks(check(d, "space", { automatic: true })),
    false,
    "Automatic has an account that pays for automations",
  );
  assert.equal(
    asks(check({ ...d, ai: { keyId: "#Team_Credits" } })),
    false,
    "the automation's own AI account covers the step",
  );
  assert.equal(asks(check({ ...d, ai: { backupKeyId: "#Backup" } })), true, "a backup alone is not a main");
  assert.equal(asks(check(d, "personal")), false);
});

test("a web request trigger on a Personal Automation offers Move to Space only in a Team Space, to someone who may make Space Automations", async () => {
  const { offersMoveToSpace } = await import("./model.ts");
  const def = { triggers: [{ key: "webhook" }], nodes: [] };
  const first = check(def, "personal")[0];
  assert.match(String(first?.message), /web request/);
  assert.equal(offersMoveToSpace("personal", def, first, {}), true);
  assert.equal(
    offersMoveToSpace("personal", def, first, { personalSpace: true }),
    false,
    "no Space Automations in a Personal Space",
  );
  assert.equal(
    offersMoveToSpace("personal", def, first, { canSpace: false }),
    false,
    "never a door the person cannot use",
  );
  assert.equal(offersMoveToSpace("space", def, first, {}), false);
});

test("no card's second line is template code: a {{ }} reference reads as the chip it is in the editor (owner, 13 Nov 2026)", () => {
  const name = (id: string): string => (id === "find" ? "Find the lead" : id);
  // the Weekly digest he opened: a step whose inputs are plain fields, and one whose text brings in the trigger
  assert.equal(
    subtitleOf(
      {
        id: "s1",
        key: "set_fields",
        input: { type: "{{ trigger.type }}", recordId: "{{ trigger.recordId }}" },
        next: [],
      },
      { step: name },
    ),
    "Type ‹Trigger · Type› · Record ‹The record that started this›",
  );
  assert.equal(
    subtitleOf(
      {
        id: "s2",
        key: "post_message",
        input: {
          text: "A new {{ trigger.type }} came in from a form. Open record {{ trigger.recordId }} to follow up.",
        },
        next: [],
      },
      { step: name },
    ),
    "Text A new ‹Trigger · Type› came in from a form. Open record ‹The record that started this› to follow up.",
  );
  assert.equal(
    subtitleOf(
      {
        id: "s3",
        key: "post_message",
        input: { text: "Found {{ steps.find.out.count }} and {{ steps.gone.out }}" },
        next: [],
      },
      { step: name },
    ),
    "Text Found ‹Find the lead · Count› and ‹gone›",
  );
  // a step's input is named by the plain word a person would use (lib/step-input-labels.ts), never the key and never "Id"
  const sub = (input: Record<string, unknown>, names = {}): string =>
    subtitleOf({ id: "s4", key: "set_fields", input, next: [] }, { step: name, ...names });
  assert.equal(sub({ recordId: "abc", due: "tomorrow" }), "Record abc · Due tomorrow");
  assert.equal(sub({ url: "https://x.example", json: "{}" }), "Web address https://x.example · Data {}");
  assert.equal(sub({ q: "invoices", mime: "pdf" }), "Search words invoices · File type pdf");
  // a card never prints an id value: it names the thing when it knows it, else says what kind of thing it is
  const recId = "rec_01a1d27b165742ddb20032cbd182aaf9",
    fldId = "fld_01a1d27b165742ddb20032cbd182aaf9";
  assert.equal(sub({ folderId: fldId, recordId: recId }), "A folder · A record");
  assert.equal(
    sub({ recordId: recId }, { thing: (id: string) => (id === recId ? "Ada Lovelace" : undefined) }),
    "Record Ada Lovelace",
  );
  assert.equal(sub({ agentId: "agt_01a1d27b165742ddb20032cbd182aaf9" }), "An agent");
  for (const s of [sub({ folderId: fldId, recordId: recId }), sub({ spreadsheetId: fldId })])
    assert.deepEqual(rawIdsIn(s), [], s);
  // every kind of step that summarises its inputs, each with a template in every field it reads: none shows braces
  const tpl = "{{ trigger.recordId }}";
  const nodes: Definition["nodes"] = [
    { id: "a", key: "ai", input: { prompt: `Reply about ${tpl}` }, next: [] },
    { id: "b", key: "http_request", input: { method: "POST", url: `https://x.example/${tpl}` }, next: [] },
    { id: "c", key: "loop", input: { items: tpl, maxIterations: 5 }, next: [] },
    { id: "d", key: "stop", input: { message: `Done with ${tpl}` }, next: [] },
    { id: "e", key: "approval", input: { summary: `Send ${tpl}?`, timeout: "1 day" }, next: [] },
    { id: "f", key: "wait", input: { note: `Waits for ${tpl}` }, next: [] },
    {
      id: "g",
      key: "send_email",
      input: { to: tpl, subject: `Hello {{first_name|there}}`, mailboxId: "mbx_main" },
      next: [],
    },
    { id: "h", key: "create_task", input: { title: tpl, notes: tpl }, next: [] },
    { id: "i", key: "code", input: { source: `// ${tpl}\nreturn 1` }, next: [] },
    { id: "j", key: "connector_request", input: { connector: "crm", action: tpl }, next: [] },
  ];
  for (const n of nodes) {
    const sub = subtitleOf(n, { step: name });
    assert.ok(!sub.includes("{{") && !sub.includes("}}"), `${n.key}: "${sub}" shows template code`);
    assert.ok(!/\bid\b/i.test(sub), `${n.key}: "${sub}" has the word id on a card`);
  }
  // the whole layout: every card of a definition built from those steps
  const def: Definition = {
    triggers: [{ key: "record_change" }],
    start: ["a"],
    nodes: nodes.map((n, i) => ({ ...n, next: i + 1 < nodes.length ? [nodes[i + 1]!.id] : [] })),
  };
  for (const c of layout(def).cards)
    assert.ok(!c.sub.includes("{{") && !/\bid\b/i.test(c.sub), `card ${c.id}: "${c.sub}"`);
  // acronyms keep their capitals; the word id is never shown
  assert.equal(
    subtitleOf(
      {
        id: "s5",
        key: "post_message",
        input: { text: "{{ trigger.callbackURL }} {{ trigger.AIModel }} {{ steps.find.out.userID }}" },
        next: [],
      },
      { step: name },
    ),
    "Text \u2039Trigger \u00b7 Callback URL\u203a \u2039Trigger \u00b7 AI model\u203a \u2039Find the lead \u00b7 User\u203a",
  );
  // a reference with no friendly name falls back to the field's words, never "id"
  assert.equal(
    subtitleOf(
      { id: "s4", key: "post_message", input: { text: "{{ trigger.invoiceId }} {{ steps.find.out.id }}" }, next: [] },
      { step: name },
    ),
    "Text \u2039Trigger \u00b7 Invoice\u203a \u2039Find the lead \u00b7 Reference\u203a",
  );
});

test("an AI step whose account is gone says so in words, never with the account's id (owner, 13 Nov 2026)", () => {
  const ai = {
    id: "a",
    key: "ai",
    input: { prompt: "Reply to the lead" },
    ai: { keyId: "acc_0a1b2c3d4e5f6071", backupKeyId: "acc_ffeeddccbbaa9988" },
    next: [],
  } as unknown as Parameters<typeof subtitleOf>[0];
  assert.equal(subtitleOf(ai), "Reply to the lead. A removed AI account, then A removed AI account");
  assert.equal(
    subtitleOf(ai, {
      key: (id) => (id === "acc_0a1b2c3d4e5f6071" ? "Team account" : (undefined as unknown as string)),
    }),
    "Reply to the lead. Team account, then A removed AI account",
  );
});

test("words only when exact: a step that does not divide the hour, or a day some months lack, shows the line as it is", async () => {
  const { cronWords } = await import("./model.ts");
  for (const odd of ["*/45 * * * *", "0 9 31 * *"]) assert.equal(cronWords(odd), null, odd);
});
