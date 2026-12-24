// "Browser and terminal" in a project and in a goal, through the app's own way of opening a surface: the panel asks the Space for the browsers and terminals of the agents there,
// and what it gets is something to show, an answer of nothing, or a failure. It never stays silent (24 Dec 2026: the panel opened as an empty area, because its questions reached the Space under names it does not have).
import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "test-renderer";
import { flush, installDom } from "../../../../ui/src/testing/dom.ts";
import { createRegistry } from "../../../../ui/src/v2/registry.ts";
import type { Surface } from "../../../../ui/src/v2/surface.ts";
import type { WorkState } from "../../../../ui/src/v2/work/queries.ts";
import { ShellRuntimeProvider } from "../shell/providers/runtime.tsx";
import type { ShellRuntime } from "../shell/providers/runtime.tsx";
import { V2Surface } from "./V2Surface.tsx";

const NAMES: Record<string, string> = { agt_sage: "Sage", agt_mira: "Mira", agt_else: "Else" };
const profile = (agentId: string, o: object = {}): object => ({ agentId, running: true, tabs: 1, busy: false, viewers: 0, state: "running", access: "owner", ...o });
const space = (o: { profiles?: object[]; terminals?: object[] } = {}): Record<string, (i: never) => unknown> => ({
  "goals.get": () => ({ goal: { leadAgentId: "agt_mira", helpers: [{ kind: "agent", id: "agt_sage" }, { kind: "person", id: "usr_ben" }] } }),
  "projects.members.list": () => ({ members: [{ kind: "person", principal: "usr_me", role: "lead" }, { kind: "agent", principal: "agt_sage", role: "member" }, { kind: "agent", principal: "agt_mira", role: "lead" }] }),
  "agents.get": (i: { agentId: string }) => ({ agent: { name: NAMES[i.agentId] } }),
  "computers.browser.profiles": () => ({ profiles: o.profiles ?? [profile("agt_else"), profile("agt_sage", { takeoverBy: "usr_me", tabs: 2 }), profile("agt_mira")] }),
  "terminal.list": () => ({ terminals: o.terminals ?? [{ terminalId: "trm_1", name: "check list", agentId: "agt_sage", state: "running", exitCode: null }, { terminalId: "trm_2", name: "other", agentId: "agt_else", state: "running", exitCode: null }] }),
});

/** Opens the panel for a place and hands over the first thing it is told, or undefined when it is told nothing. */
async function opened(id: string, caps: Record<string, (i: never) => unknown>): Promise<unknown> {
  const undo = installDom();
  try {
    const heard: unknown[] = [];
    const reg = createRegistry();
    reg.add("work", "Work", {
      load: async () => ({
        mount: (_el, ctx): Surface => {
          const off = ctx.data.watch("work.state", { project: ctx.id }, (v) => void heard.push(v));
          return { update() {}, unmount: off };
        },
      }),
      live: () => import("../../../../ui/src/v2/work/live.ts"),
    });
    const rt = {
      me: { id: "usr_me", name: "Me" },
      space: { id: "spc_1", kind: "company", name: "Harbor" },
      assistant: { id: "agt_vyre", name: "Vyre" },
      clock: () => ({ now: 0, offsetMin: 0 }),
      permissions: [],
      principals: { getSnapshot: () => ({ status: "ready", data: [] }), subscribe: () => () => undefined },
      call: async (cap: string, input: never) => {
        const f = caps[cap];
        if (!f) throw Object.assign(new Error(`no capability ${cap}`), { status: 404 });
        return f(input);
      },
    } as unknown as ShellRuntime;
    const r = createRoot();
    await act(async () => r.render(<ShellRuntimeProvider value={rt}><V2Surface name="work" id={id} registry={reg} /></ShellRuntimeProvider>));
    for (let n = 0; n < 40 && !heard.length; n++) await act(async () => flush());
    await act(async () => r.unmount());
    return heard[0];
  } finally {
    undo();
  }
}

for (const [place, id] of [["a project", "prj_1"], ["a goal", "gol_1"]] as const) {
  test(`${place} shows the browsers and terminals of its own agents, the lead's first`, async () => {
    const s = (await opened(id, space())) as WorkState;
    assert.deepEqual(s?.tabs.map((t) => [t.id, t.agent, t.held]), [["browser:agt_mira", "mira", false], ["browser:agt_sage", "sage", true]]);
    assert.deepEqual(s.tabs.map((t) => t.title), ["Mira's browser", "Sage's browser, 2 tabs"], "each tab says whose browser it is");
    assert.deepEqual(s.terms.map((t) => [t.id, t.agent]), [["trm_1", "sage"]]);
  });
  test(`${place} with nothing open answers that there is nothing`, async () => {
    assert.equal(await opened(id, space({ profiles: [profile("agt_else")], terminals: [] })), null);
  });
  test(`${place} whose browsers can not be read says that it failed`, async () => {
    const down = { ...space(), "computers.browser.profiles": () => { throw Object.assign(new Error("down"), { status: 503 }); } };
    assert.deepEqual(await opened(id, down), { failed: true });
  });
}
