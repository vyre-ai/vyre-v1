// The page behind a project's name when the project has no goal: its name, one line and one button, never an empty page. It runs on the page's own live maps, as in the app, over a pretend server.
import assert from "node:assert/strict";
import test from "node:test";
import { createTestClock } from "../clock.ts";
import { createLiveProvider } from "../provider/index.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import { rig, settle } from "./rig.ts";

interface Server { name?: string; goals?: { id: string; status: string; title?: string }[]; count?: number; down?: string[]; lead?: string; refuse?: string }
const all = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await settle();
};
async function page(s: Server) {
  const asked: string[] = [];
  const made: Record<string, unknown>[] = [];
  let changed: (() => void) | undefined;
  const client: LiveClient = {
    changes: { subscribe: (f) => ((changed = () => f(false, true)), () => (changed = undefined)) },
    call: async (cap, input) => {
      asked.push(cap);
      if (s.down?.includes(cap)) throw new Error("down");
      if (cap === "projects.get" && s.name) return { project: { projectId: "prj_web", title: s.name } };
      if (cap === "goals.list") return { goals: (input as { scope: string; projectId: string }).scope === "project" && (input as { projectId: string }).projectId === "prj_web" ? (s.goals ?? []) : [] };
      if (cap === "goals.count" && s.count !== undefined) return { count: s.count };
      if (cap === "projects.teammates.list") return { teammates: [], ...(s.lead ? { leadAgentId: s.lead } : {}) };
      if (cap === "agents.list") return { agents: [{ agentId: "agt_juno", chief: true }] };
      if (cap === "goals.create") {
        if (s.refuse) throw Object.assign(new Error(s.refuse), { code: "goals.validation.precondition_failed" });
        made.push(input as Record<string, unknown>);
        s.goals = [{ id: "gol_new", status: "active" }];
        return { goal: { id: "gol_new" } };
      }
      throw Object.assign(new Error("not found"), { code: "goals.validation.not_found", input });
    },
  };
  const clock = createTestClock(1_797_498_000_000);
  const r = await rig("goal", [], "light", createLiveProvider(client, maps, clock), "prj_web");
  await all();
  const tick = async (): Promise<void> => {
    changed?.();
    clock.advance(5000);
    await all();
  };
  return { r, asked, made, s, tick, clock };
}

test("a project with no goal shows its name, says so and offers to add one", async () => {
  const { r, asked } = await page({ name: "Website", count: 0 });
  assert.match(r.html(), /<h1>Website<\/h1>/);
  assert.match(r.html(), /No goal yet\./);
  await r.press("begin");
  assert.deepEqual(r.opens, [{ kind: "project", id: "prj_web", begin: "goal" }]);
  assert.ok(!asked.includes("goals.get"), "a project's id is never asked for as a goal");
});

test("a goal of a colleague that the reader may open is opened, and one that runs comes before one that is over", async () => {
  const { r, asked } = await page({ name: "Website", goals: [{ id: "gol_old", status: "done" }, { id: "gol_1", status: "active" }] });
  assert.doesNotMatch(r.html(), /No goal yet|Add a goal/);
  assert.ok(asked.includes("goals.get"), "the goal is read");
});

test("a project whose goals are all over offers a new one to who may change it, and keeps the last one in reach", async () => {
  const goals = [{ id: "gol_old", status: "done", title: "Ship <the> site" }];
  const { r } = await page({ name: "Website", goals, count: 1 });
  assert.match(r.html(), /The last goal is over\./);
  assert.match(r.html(), /What should be done\?/);
  assert.match(r.html(), /See Ship &lt;the&gt; site/);
  await r.press("last");
  assert.deepEqual(r.opens, [{ kind: "goal", id: "gol_old" }]);
  for (const s of [{ name: "Website", goals }, { name: "Website", goals, count: 2 }] as Server[]) {
    const other = await page(s);
    assert.doesNotMatch(other.r.html(), /What should be done/, "no right to change the project, or a goal they may not open: no form");
    assert.ok(other.asked.includes("goals.get"), "the goal that is over is shown");
  }
});

test("a goal the reader may not open is not called none", async () => {
  const hidden = (await page({ name: "Website", count: 1 })).r.html();
  assert.match(hidden, /has a goal that you cannot open/);
  assert.doesNotMatch(hidden, /No goal yet|data-ga="begin"/);
  const untold = (await page({ name: "Website" })).r.html();
  assert.match(untold, /no goal here that you can open/);
  assert.doesNotMatch(untold, /No goal yet/);
  assert.doesNotMatch(untold, /Add a goal|data-ga="begin"/, "only who may change the project is offered a goal");
});

test("a project's name is only text", async () => {
  const { r } = await page({ name: "<img src=x>", count: 0 });
  assert.doesNotMatch(r.html(), /<img/);
  assert.match(r.html(), /&lt;img/);
});

test("a project or its goals that can not be read say so and offer no goal", async () => {
  for (const s of [{}, { name: "Website", down: ["goals.list"] }] as Server[]) {
    const { r } = await page(s);
    assert.match(r.html(), /could not be opened/);
    assert.doesNotMatch(r.html(), /data-ga="begin"/);
  }
});

test("the goal's own page takes over when the project gets one, and closing it stops everything", async () => {
  const p = await page({ name: "Website", count: 0 });
  p.s.goals = [{ id: "gol_1", status: "active" }];
  await p.tick();
  assert.doesNotMatch(p.r.html(), /No goal yet/);
  assert.ok(p.asked.includes("goals.get"), "the goal is read");
  p.r.unmount();
  assert.equal(p.r.html(), "");
});

test("while the project is read the page says it is opening", async () => {
  const never = createLiveProvider({ changes: { subscribe: () => () => undefined }, call: () => new Promise(() => undefined) }, maps, createTestClock(1));
  const r = await rig("goal", [], "light", never, "prj_web");
  assert.match(r.html(), /Opening…/);
  assert.doesNotMatch(r.html(), /Add a goal/);
});

/** Types the words, picks when it is due, and presses the button. */
async function add(p: Awaited<ReturnType<typeof page>>, words: string, days = "7"): Promise<void> {
  const field = (value: string, key: string) => ({ value, dataset: { [key]: "" }, matches: (q: string) => q === `[data-${key}]` }) as never;
  p.r.f.fire("input", { target: field(words, "gt") });
  p.r.f.fire("change", { target: field(days, "days") });
  p.r.f.fire("submit", { target: { matches: (q: string) => q === "[data-newgoal]" } });
  await all();
}

test("a person adds a goal here: it is made for the project with its lead agent, and the goal page takes over", async () => {
  const p = await page({ name: "Website", count: 0, lead: "agt_mira" });
  assert.match(p.r.html(), /What should be done\?/);
  await add(p, "  Have the site live  ", "14");
  assert.equal(p.made.length, 1);
  const g = p.made[0] as { title: string; projectId: string; leadAgentId: string; deadline: number; finish: unknown };
  assert.deepEqual([g.title, g.projectId, g.leadAgentId, g.finish], ["Have the site live", "prj_web", "agt_mira", { kind: "owner", line: "Have the site live" }]);
  assert.equal(g.deadline, p.clock.now() + 14 * 86_400_000);
  assert.doesNotMatch(p.r.html(), /No goal yet/);
  assert.ok(p.asked.includes("goals.get"), "the new goal is read");
});

test("a project with no lead gets the Chief of Staff, and empty words make nothing", async () => {
  const p = await page({ name: "Website", count: 0 });
  await add(p, "   ");
  assert.equal(p.made.length, 0);
  assert.match(p.r.html(), /Say what should be done\./, "the press is answered, never silent");
  await add(p, "Ship it");
  assert.equal(p.made[0]!["leadAgentId"], "agt_juno");
});

test("a refused goal says why and keeps the words", async () => {
  const p = await page({ name: "Website", count: 0, refuse: "You cannot make goals here." });
  await add(p, "Ship <it>");
  assert.match(p.r.html(), /You cannot make goals here\./);
  assert.match(p.r.html(), /value="Ship &lt;it&gt;"/);
});
