// computers.agent_tabs: the tabs an agent has open, from its Space browser and from the calling person\x27s own Chrome, for whoever may see that agent\x27s computer. It never starts a browser.
import test from "node:test";
import assert from "node:assert/strict";
import { bindPersonalChrome } from "../projections.ts";
import type { PersonalChrome } from "../../../lib/personal-chrome.ts";
import { bindSpaceBrowser } from "../sbrowser/port.ts";
import type { BrowserTab, SpaceBrowser } from "../sbrowser/port.ts";
import { codeOf, DANA, harness, OMAR } from "../fixtures/harness.ts";
import { tool } from "./tools.fixture.ts";

const respond = {
  "agents.share_class": (i: Record<string, unknown>) => {
    if (i["agentId"] === "agt_dex") return { ownerId: DANA, class: "space", people: [] };
    if (i["agentId"] === "agt_dana_ast") return { ownerId: DANA, class: "private", people: [] };
    throw new Error("no such agent");
  },
};
const as = (person: string, manager = false) => harness({ principal: { kind: "person", id: person }, manager, respond });
const ask = (h: ReturnType<typeof as>, agentId = "agt_dex") => tool["computers.agent_tabs"]!(h.ctx, { agentId });

const shared: BrowserTab[] = [
  { id: "T1", url: "https://a.example/", title: "A page", used: 100, closesAt: 500 },
  { id: "T2", url: "https://b.example/", title: "", used: 300, stays: "typed", thread: "thr_1" },
];

function rig(o: { tabs?: () => Promise<BrowserTab[]>; own?: unknown; offline?: boolean } = {}) {
  const asked: string[] = [];
  const sb = {
    async tabs(id: string) {
      asked.push(`shared ${id}`);
      return o.tabs ? o.tabs() : shared;
    },
    async profileUsed() {
      return false;
    },
    async profiles() {
      return { profiles: [], maxRunning: 6 };
    },
  } as unknown as SpaceBrowser;
  bindSpaceBrowser(sb);
  bindPersonalChrome({
    async available(a: { person: string }) {
      return !o.offline && a.person === DANA;
    },
    async call(a: { tool: string; agent: { id: string }; person?: string }) {
      asked.push(`${a.tool} ${a.agent.id} ${a.person}`);
      if (o.own instanceof Error) throw o.own;
      return { tabs: o.own ?? [] };
    },
  } as unknown as PersonalChrome);
  return asked;
}
const off = (): void => {
  bindSpaceBrowser(null);
  bindPersonalChrome(null);
};

test("the Space browser\x27s tabs and the caller\x27s own Chrome\x27s, newest first, each with why it stays or when it closes", async () => {
  const asked = rig({ own: [{ id: "7", name: "Mine", lastUsedAt: 200, closesAt: 900, secret: "x" }] });
  try {
    assert.deepEqual(await ask(as(DANA)), {
      tabs: [
        { id: "T2", name: "https://b.example/", where: "shared", threadId: "thr_1", lastUsedAt: 300, stays: "typed" },
        { id: "7", name: "Mine", where: "own", lastUsedAt: 200, closesAt: 900 },
        { id: "T1", name: "A page", where: "shared", lastUsedAt: 100, closesAt: 500 },
      ],
    });
    assert.deepEqual(asked.sort(), [`chrome_agent_tabs agt_dex ${DANA}`, "shared agt_dex"]);
  } finally {
    off();
  }
});

test("an offline Chrome or a browser that does not answer gives no rows of that kind, not an error", async () => {
  rig({ offline: true, tabs: () => Promise.reject(new Error("down")) });
  try {
    assert.deepEqual(await ask(as(DANA)), { tabs: [] });
  } finally {
    off();
  }
  rig({ own: new Error("unknown_tool") });
  try {
    assert.deepEqual((await ask(as(DANA))).tabs.map((t: { id: string }) => t.id), ["T2", "T1"]);
  } finally {
    off();
  }
});

test("only whoever may see the agent\x27s computer: an Assistant\x27s tabs are its person\x27s alone, and an agent may not ask", async () => {
  const asked = rig();
  try {
    for (const h of [as(OMAR, true), as(OMAR)])
      await assert.rejects(() => ask(h, "agt_dana_ast"), (e) => codeOf(e) === "permission.no_grant");
    const agent = harness({ principal: { kind: "agent", id: "agt_dex" }, actingFor: DANA, respond });
    await assert.rejects(() => ask(agent), (e) => codeOf(e) === "permission.no_grant");
    assert.deepEqual(asked, []);
  } finally {
    off();
  }
});

test("while another person holds the browser its tabs are theirs to see", async () => {
  const asked = rig();
  try {
    const dana = as(DANA);
    await ask(dana);
    dana.ctx.db.run("INSERT INTO computers_browser_hold (profile_id, person_id, since, seen) VALUES (?, ?, ?, ?)", "agt_dex", OMAR, dana.ctx.now(), dana.ctx.now());
    asked.length = 0;
    assert.deepEqual(await ask(dana), { tabs: [] });
    assert.ok(!asked.some((a) => a.startsWith("shared")));
  } finally {
    off();
  }
});
