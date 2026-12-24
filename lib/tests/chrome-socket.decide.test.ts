// The one decision an extension may make over its own Space socket (lib/chrome-socket.ts decideOwn): let go, or refuse, a send that its OWN Chrome holds, and nothing else. The Gate's record
// says what the held call is, the extension says what it holds, and the call goes to the gateway only when both agree.
import test from "node:test";
import assert from "node:assert/strict";
import { createChromeSocket } from "../chrome-socket.ts";
import { cardDigest } from "../chrome-card-digest.ts";
import type { DirectSession, SocketPeer } from "../chrome-socket.ts";

const ILIAN: DirectSession = { sessionId: "ses_ilian", person: "usr_ilian", device: "dev_chrome1", space: "spc_northwind" };

function fakePeer() {
  const sent: Array<Record<string, unknown>> = [];
  let onMsg: (d: { toString(): string }, binary: boolean) => void = () => undefined;
  const peer: SocketPeer = {
    send(t) {
      sent.push(JSON.parse(t));
      return true;
    },
    close() {},
    onMessage(f) {
      onMsg = f;
    },
    onClose() {},
    get open() {
      return true;
    },
  };
  return { peer, sent, say: (m: unknown) => onMsg(JSON.stringify(m), false) };
}

async function until(what: string, cond: () => boolean): Promise<void> {
  // a time limit, only against a hang: a count of turns ran out on a busy machine before the digest (another thread) was done
  const end = performance.now() + 20_000;
  while (!cond() && performance.now() < end) await new Promise((r) => setImmediate(r));
  assert.ok(cond(), what);
}

/** A Gate with the holds it lists, an extension that holds the cards it is given, and the calls that reached the gateway. */
type Card = { id: string; kind?: string; summary?: string; requests?: Array<{ method: string; host: string; path: string; other?: boolean }> };
const seen = (id: string, lines = 1): Card => ({
  id,
  kind: "send",
  summary: `Mira's press on a.test is about to send ${lines} request${lines === 1 ? "" : "s"}`,
  requests: Array.from({ length: lines }, (_, i) => ({ method: "POST", host: "a.test", path: `/cart${i}`, other: false })),
});
/** `holds` is one page, or several pages: each answer carries the cursor of the next. */
async function rig(holds: Record<string, unknown>[] | Record<string, unknown>[][], cards: Array<string | Card>) {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const asked: string[] = [];
  const socket = createChromeSocket({
    resolve: (t) => (t === "tok" ? ILIAN : null),
    spaceName: () => "Northwind",
    address: () => "https://northwind.example",
    call: async (_t, cap, input) => {
      calls.push({ cap, input });
      if (cap === "gate.holds.list") {
        const pages = Array.isArray(holds[0]) || holds.length === 0 ? (holds as Record<string, unknown>[][]) : [holds as Record<string, unknown>[]];
        const at = typeof input["cursor"] === "string" ? Number(input["cursor"]) : 0;
        return { holds: pages[at] ?? [], ...(at + 1 < pages.length ? { next: String(at + 1) } : {}) };
      }
      return { ok: true };
    },
    setTimer: () => ({}),
    clearTimer: () => undefined,
    setEvery: () => ({}),
    clearEvery: () => undefined,
  });
  const p = fakePeer();
  socket.accept(p.peer);
  p.say({ type: "hello", token: "tok" });
  await until("ready", () => p.sent.some((m) => m["type"] === "ready"));
  // the extension answers the host's questions about what it holds
  const answered = new Set<unknown>();
  const serve = (): void => {
    for (const m of p.sent)
      if (m["type"] === "agent.call" && !answered.has(m["id"])) {
        answered.add(m["id"]);
        asked.push(`${m["tool"]} ${JSON.stringify(m["input"])}`);
        p.say({ id: `x${answered.size}`, type: "bridge", op: "agent.result", input: { callId: m["id"], ok: true, output: { connected: true, cards: cards.map((c) => (typeof c === "string" ? { id: c } : c)) } } });
      }
  };
  let n = 0;
  const invoke = async (capability: string, input: Record<string, unknown>) => {
    const id = `r${++n}`;
    p.say({ id, type: "invoke", capability, input });
    await until(`${capability} is answered`, () => (serve(), p.sent.some((m) => m["id"] === id)));
    return p.sent.find((m) => m["id"] === id) as { ok?: boolean; error?: { code: string } };
  };
  const reached = () => calls.filter((c) => c.cap !== "gate.holds.list");
  return { invoke, reached, asked, cards, stop: () => undefined };
}

const chromeHold = (over: Record<string, unknown> = {}) => ({
  id: "hld_gate1",
  taskId: "tsk_1",
  capName: "computers.chrome.send",
  heldId: "hld_1",
  actingFor: "usr_ilian",
  state: "held",
  ...over,
});

test("Allow: an approve of a send this Chrome holds goes to the gateway once, as the person's session, with a key that makes a retry the same call", async () => {
  const r = await rig([chromeHold()], [seen("hld_1")]);
  try {
    const digest = await cardDigest(seen("hld_1"));
    const out = await r.invoke("tasks.act", { taskId: "tsk_1", action: "approve", digest });
    assert.equal(out.ok, true);
    assert.deepEqual(r.reached(), [{ cap: "tasks.act", input: { taskId: "tsk_1", action: "approve", idempotencyKey: "chr-tasks.act-hld_gate1" } }]);
    assert.deepEqual(r.asked, ['chrome_held {"all":true,"seal":"hld_1"}'], "this extension was asked what it holds, and the card was sealed");
  } finally {
    r.stop();
  }
});

test("Don't send: a drop of a send this Chrome holds goes to the gateway; a send-back, a note or any other field does not", async () => {
  const r = await rig([chromeHold({ capName: "computers.chrome.send_pay" })], ["hld_1"]);
  try {
    assert.equal((await r.invoke("gate.deny", { holdId: "hld_gate1", taskId: "tsk_1", mode: "drop" })).ok, true);
    assert.deepEqual(r.reached(), [{ cap: "gate.deny", input: { holdId: "hld_gate1", taskId: "tsk_1", mode: "drop", idempotencyKey: "chr-gate.deny-hld_gate1" } }]);
    for (const bad of [
      { holdId: "hld_gate1", taskId: "tsk_1", mode: "send_back" },
      { holdId: "hld_gate1", taskId: "tsk_1" },
      { holdId: "hld_gate1", taskId: "tsk_1", mode: "drop", note: "x" },
      { holdId: "hld_other", taskId: "tsk_1", mode: "drop" },
    ])
      assert.equal((await r.invoke("gate.deny", bad)).error?.code, "not_allowed", JSON.stringify(bad));
    assert.equal(r.reached().length, 1, "nothing else reached the gateway");
  } finally {
    r.stop();
  }
});

test("everything else is refused, and nothing reaches the gateway: a mail hold, a reject, a person's other hold, a card this Chrome does not hold, a missing hold, a hold with no card", async () => {
  const r = await rig(
    [
      chromeHold({ id: "hld_gate2", taskId: "tsk_mail", capName: "mail.send", heldId: undefined }),
      chromeHold({ id: "hld_gate3", taskId: "tsk_other_person", actingFor: "usr_andrea" }),
      chromeHold({ id: "hld_gate4", taskId: "tsk_elsewhere", heldId: "hld_elsewhere" }),
      chromeHold({ id: "hld_gate5", taskId: "tsk_nocard", heldId: undefined }),
      chromeHold({ id: "hld_gate6", taskId: "tsk_fake", capName: "computers.chrome.sendx" }),
      chromeHold({ id: "hld_gate7", taskId: "tsk_ok" }),
    ],
    ["hld_1"],
  );
  try {
    for (const taskId of ["tsk_mail", "tsk_other_person", "tsk_elsewhere", "tsk_nocard", "tsk_fake", "tsk_nobody"])
      assert.equal((await r.invoke("tasks.act", { taskId, action: "approve" })).error?.code, "not_allowed", taskId);
    assert.equal((await r.invoke("tasks.act", { taskId: "tsk_ok", action: "reject" })).error?.code, "not_allowed", "a reject is not done from here");
    assert.equal((await r.invoke("tasks.act", { taskId: "tsk_ok", action: "approve", edits: { to: "x" } })).error?.code, "not_allowed", "an approve carries nothing else");
    assert.equal((await r.invoke("tasks.act", { action: "approve" })).error?.code, "not_allowed");
    assert.equal((await r.invoke("tasks.decide", { taskId: "tsk_ok", verdict: "approve" })).error?.code, "not_allowed");
    assert.equal((await r.invoke("gate.release", { holdId: "hld_gate7" })).error?.code, "not_allowed");
    assert.deepEqual(r.reached(), [], "not one of them reached the gateway");
  } finally {
    r.stop();
  }
});

test("a Chrome that does not answer, or that no longer holds the card, decides nothing", async () => {
  const gone = await rig([chromeHold()], []);
  try {
    assert.equal((await gone.invoke("tasks.act", { taskId: "tsk_1", action: "approve" })).error?.code, "not_allowed");
    assert.deepEqual(gone.reached(), []);
  } finally {
    gone.stop();
  }
});

test("D-1: an Allow is for the card the person saw: no digest, a wrong one, or a card that grew since is refused, and the card is sealed in the Chrome by the check", async () => {
  const r = await rig([chromeHold()], [seen("hld_1", 1)]);
  try {
    const shown = await cardDigest(seen("hld_1", 1));
    assert.equal((await r.invoke("tasks.act", { taskId: "tsk_1", action: "approve" })).error?.code, "not_allowed", "no digest");
    assert.equal((await r.invoke("tasks.act", { taskId: "tsk_1", action: "approve", digest: "x".repeat(43) })).error?.code, "not_allowed", "a digest of nothing seen");
    // a request fired just before the press joined the card after the person looked: the live card is now bigger than the one they saw
    r.cards.splice(0, r.cards.length, seen("hld_1", 2));
    const late = await r.invoke("tasks.act", { taskId: "tsk_1", action: "approve", digest: shown });
    assert.equal(late.error?.code, "not_allowed");
    assert.match(String((late as { error?: { message?: string } }).error?.message), /It changed\. Look again/);
    assert.deepEqual(r.reached(), [], "nothing reached the gateway");
    // looking again, the person Allows what is on the card now
    assert.equal((await r.invoke("tasks.act", { taskId: "tsk_1", action: "approve", digest: await cardDigest(seen("hld_1", 2)) })).ok, true);
    assert.equal(r.reached().length, 1);
    assert.ok(r.asked.every((a) => a === 'chrome_held {"all":true,"seal":"hld_1"}'), "every Allow check seals the card first");
    // a refusal needs no digest and seals nothing
    const d = await rig([chromeHold()], [seen("hld_1")]);
    assert.equal((await d.invoke("gate.deny", { holdId: "hld_gate1", taskId: "tsk_1", mode: "drop" })).ok, true);
    assert.deepEqual(d.asked, ['chrome_held {"all":true}']);
  } finally {
    r.stop();
  }
});

test("more than one page of held holds: the hold on a later page is still found", async () => {
  const filler = Array.from({ length: 3 }, (_, i) => chromeHold({ id: `hld_f${i}`, taskId: `tsk_f${i}`, heldId: `hld_f${i}` }));
  const r = await rig([filler, [chromeHold({ id: "hld_last", taskId: "tsk_last", heldId: "hld_9" })]], [seen("hld_9")]);
  try {
    assert.equal((await r.invoke("tasks.act", { taskId: "tsk_last", action: "approve", digest: await cardDigest(seen("hld_9")) })).ok, true);
    assert.equal((await r.invoke("tasks.act", { taskId: "tsk_nowhere", action: "approve", digest: "d" })).error?.code, "not_allowed");
  } finally {
    r.stop();
  }
});
