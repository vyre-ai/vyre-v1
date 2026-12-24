// An Allow that Vyre refuses before the browser is asked leaves the send where it was, so the next Allow sends it. Once the browser was asked and did not answer well, a second try stays refused (K8).
// The real handlers over the real repeat store, with a scripted browser service.
import test from "node:test";
import assert from "node:assert/strict";
import { createIdempotency } from "../../../kernel/src/idempotency/index.ts";
import { bindSpaceBrowser } from "../sbrowser/port.ts";
import type { SpaceBrowser } from "../sbrowser/port.ts";
import { resetRoom, setRoomWaitMs } from "../sbrowser/room.ts";
import { dropPause, setWaitMs, waitingOn } from "../sbrowser/pause.ts";
import { ToolError } from "../handlers/tools/common.ts";
import { asPerson, DANA, harness } from "../fixtures/harness.ts";
import { tool } from "./tools.fixture.ts";

const SENDS = ["computers.chrome.send", "computers.chrome.send_pay", "computers.chrome.send_delete"] as const;
const respond = { "agents.share_class": () => ({ ownerId: DANA, class: "space", people: [] }) };

function rig() {
  const store = new Map<string, never>();
  const idem = createIdempotency({
    get: (k) => store.get(k) ?? null,
    put: (k, _p, _c, rec) => void store.set(k, rec as never),
    settle: (k, _p, _c, rec) => void store.set(k, rec as never),
    release: (k) => void store.delete(k),
  });
  const asked: string[] = [];
  const answers: Array<() => never> = [];
  const others: Array<Record<string, unknown>> = [];
  const sb = {
    available: async () => true,
    tool: async (a: { tool: string }) => {
      asked.push(a.tool);
      answers.shift()?.();
      return { sent: true };
    },
    takeover: async () => undefined,
    giveBack: async () => undefined,
    profileUsed: async () => true,
    downloads: async () => [],
    profiles: async () => ({ profiles: others, maxRunning: 1 }),
    health: async () => ({ ok: true }),
  } as unknown as SpaceBrowser;
  bindSpaceBrowser(sb);
  const dana = harness({ principal: { kind: "person", id: DANA }, manager: false, respond });
  dana.fake.host.capacity = async () => ({ totalMb: 8192, freeMb: 6000, cpus: 4, os: "linux" });
  const agent = asPerson(dana, { kind: "agent", id: "agt_dex" }, { actingFor: DANA, respond });
  return {
    asked,
    answers,
    others,
    dana,
    person: (cap: string) => tool[cap]!(dana.ctx, { agentId: "agt_dex" }),
    /** One press on Allow: the same send under the same key, as the approval makes it. */
    allow: (cap: string): Promise<{ sent: boolean }> => {
      const input = { heldId: "held_1", idempotencyKey: "k1" };
      return idem.once("agt_dex", cap, "k1", input, async (began) => {
        began();
        return (await tool[cap]!(agent.ctx, input)) as { sent: boolean };
      });
    },
  };
}
const clean = (): void => {
  bindSpaceBrowser(null);
  resetRoom();
  setWaitMs(null);
  setRoomWaitMs(null);
};
const saying = (words: RegExp) => (e: unknown) => {
  assert.match(JSON.stringify(e), words);
  return true;
};
const mayHaveRun = (e: unknown): boolean => (e as { code?: string }).code === "may_have_run";

for (const cap of SENDS) {
  test(`${cap}: refused while a person has the controls, it goes once when they are given back`, async () => {
    const r = rig();
    try {
      await r.person("computers.browser.take_over");
      await assert.rejects(r.allow(cap), saying(/controls/));
      assert.deepEqual(r.asked, [], "the browser was never asked");
      await r.person("computers.browser.give_back");
      assert.equal((await r.allow(cap)).sent, true);
      assert.equal((await r.allow(cap)).sent, true, "one more press reads the answer");
      assert.deepEqual(r.asked, ["chrome_send"], "and it was sent once");
    } finally {
      clean();
    }
  });

  test(`${cap}: the browser was asked and failed or was too slow, so a second try is refused`, async () => {
    for (const failure of [new ToolError("timeout", "It took too long."), new ToolError("unavailable", "It went away."), new Error("socket closed")]) {
      const r = rig();
      try {
        r.answers.push(() => {
          throw failure;
        });
        await assert.rejects(r.allow(cap));
        await assert.rejects(r.allow(cap), mayHaveRun);
        assert.deepEqual(r.asked, ["chrome_send"]);
      } finally {
        clean();
      }
    }
  });
}

test("refused because the browser stayed paused, it goes after Resume", async () => {
  const r = rig();
  try {
    setWaitMs(1);
    await r.person("computers.browser.pause");
    await assert.rejects(r.allow(SENDS[0]), saying(/browser_paused/));
    await r.person("computers.browser.resume");
    assert.equal((await r.allow(SENDS[0])).sent, true);
    assert.deepEqual(r.asked, ["chrome_send"]);
  } finally {
    clean();
  }
});

test("refused because the browser was stopped while it waited, it goes at the next Allow", async () => {
  const r = rig();
  try {
    await r.person("computers.browser.pause");
    const refused = assert.rejects(r.allow(SENDS[0]), saying(/browser_stopped/));
    while (waitingOn("agt_dex") === 0) await new Promise((ok) => setImmediate(ok));
    dropPause(r.dana.ctx, "agt_dex", { stopped: true });
    await refused;
    assert.equal((await r.allow(SENDS[0])).sent, true);
    assert.deepEqual(r.asked, ["chrome_send"]);
  } finally {
    clean();
  }
});

test("the browser service itself refuses before it runs anything (a takeover, a stop, a reopened browser): the next Allow goes", async () => {
  for (const [no, times] of [
    [new ToolError("paused", "A person has the controls. The tools wait until they give them back.", "profile_held"), 2],
    [new ToolError("paused", "The browser is stopped. Resume it first."), 1],
    [new ToolError("bad_input", "Your browser was reopened.", "browser_reopened"), 1],
  ] as const) {
    const r = rig();
    try {
      for (let i = 0; i < times; i++)
        r.answers.push(() => {
          throw no;
        });
      await assert.rejects(r.allow(SENDS[0]));
      assert.equal((await r.allow(SENDS[0])).sent, true, no.message);
    } finally {
      clean();
    }
  }
});

test("refused because there was no room to start the browser, it goes when there is room", async () => {
  const r = rig();
  try {
    setRoomWaitMs(1);
    r.dana.fake.host.capacity = async () => ({ totalMb: 512, freeMb: 0, cpus: 1, os: "linux" });
    await assert.rejects(r.allow(SENDS[0]), saying(/browser_full/));
    assert.deepEqual(r.asked, []);
    setRoomWaitMs(null);
    r.dana.fake.host.capacity = async () => ({ totalMb: 8192, freeMb: 6000, cpus: 4, os: "linux" });
    assert.equal((await r.allow(SENDS[0])).sent, true);
    assert.deepEqual(r.asked.filter((t) => t === "chrome_send"), ["chrome_send"]);
  } finally {
    clean();
  }
});

test("the browser service says it is full and no room comes: the refusal says so, and the next Allow goes", async () => {
  const r = rig();
  try {
    r.answers.push(() => {
      setRoomWaitMs(20);
      r.others.push({ profileId: "agt_other", spaceId: "spc_other", running: true });
      throw new ToolError("unavailable", "Every browser is in use.", "browser_full");
    });
    await assert.rejects(r.allow(SENDS[0]), saying(/browser_full/));
    setRoomWaitMs(null);
    r.others.length = 0;
    assert.equal((await r.allow(SENDS[0])).sent, true);
  } finally {
    clean();
  }
});
