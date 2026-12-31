// The projects on an agent's page: what is offered, what a press does, and what the live map asks the Space.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createTestClock } from "../clock.ts";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { createLiveProvider } from "../provider/live.ts";
import type { LiveClient } from "../provider/types.ts";
import { maps } from "./live.ts";
import type { Everyone, Sheet } from "./model.ts";
import { agentHtml } from "./profile.ts";
import type { Look } from "./profile.ts";
import { projectsLine, readFree } from "./projects.ts";

after(closeBrowser);
type Opened = { open?: { kind: string; id?: string; title?: string } };
const about = async (id: string) => {
  const s = await openSurface("team", { view: "", id, now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 900 } });
  await s.waitFor(".on .big");
  await s.click('.tabs [data-k="about"]');
  return s;
};

test("an agent's page names its projects, and one press on another one adds it there", async () => {
  const s = await about("mira");
  assert.deepEqual(await s.page.locator('[data-a="project"]').allInnerTexts(), ["Clinic outreach"]);
  await s.click('.ln [data-k="project"]');
  await s.waitFor('[data-a="project-add"]');
  assert.deepEqual(await s.page.locator('[data-a="project-add"]').allInnerTexts(), ["Demo calls", "Price page"], "the one it is in is not offered");
  await s.click('[data-a="project-add"][data-id="p_demo"]');
  await s.page.waitForFunction(() => !document.querySelector(".mods"));
  assert.deepEqual(await s.page.locator('[data-a="project"]').allInnerTexts(), ["Clinic outreach", "Demo calls"]);
  await s.click('[data-a="project"][data-id="p_demo"]');
  assert.deepEqual((await s.events()).map((e: Opened) => e.open).filter(Boolean).map((o) => [o!.kind, o!.id, o!.title]), [["project", "p_demo", "Demo calls"]]);
  await s.page.close();
});

test("an agent in no project can be added to one, and Escape closes the list", async () => {
  const s = await about("sage");
  assert.equal(await s.page.locator('.ln [data-k="project"]').innerText(), "Add to a project");
  await s.click('.ln [data-k="project"]');
  await s.waitFor('[data-a="project-add"]');
  await s.page.keyboard.press("Escape");
  assert.equal(await s.page.locator(".mods").count(), 0);
  await s.page.close();
});

test("the line says nothing it does not know, and a name is only text", () => {
  assert.equal(projectsLine("Mira", null, true, false, null), "", "projects that could not be read");
  assert.equal(projectsLine("Mira", [], false, false, null), "", "nothing to name and nothing to offer");
  assert.match(projectsLine("Mira", [], true, true, "failed"), /could not be read.*Try again/);
  assert.match(projectsLine("Mira", [], true, true, []), /no other project you can add/);
  assert.ok(!projectsLine("Mira", [{ id: "p", name: "<img src=x>" }], true, true, [{ id: "q", name: "<img src=y>" }]).includes("<img"));
});

test("an assistant names its projects and is not offered to others", () => {
  const page = (assistant: boolean): string => {
    const who = { id: "a", name: "Mira", role: "", face: "f", status: "idle", assistant, computer: false, tools: { allowed: [], denied: [] }, vaultKeys: [] };
    const sheet = { who, chats: [], lines: [], skills: [], taught: [], projects: [{ id: "p", name: "Print shop" }] } as unknown as Sheet;
    return agentHtml(sheet, { members: [], people: [] } as unknown as Everyone, { manage: true, me: "u", tab: "about", now: 0, editing: "", asking: false, teams: [] } as unknown as Look);
  };
  assert.match(page(true), /Works in .*Print shop/);
  assert.ok(!page(true).includes('data-k="project"'));
  assert.ok(page(false).includes('data-k="project"'));
});

const AGENT = "agt_0123456789abcdef0123456789abcdef";
const live = (answer: (cap: string, input: Record<string, unknown>) => unknown) => {
  const calls: { cap: string; input: Record<string, unknown> }[] = [];
  const client: LiveClient = {
    async call(cap, input) {
      calls.push({ cap, input: input as Record<string, unknown> });
      return answer(cap, input as Record<string, unknown>);
    },
  };
  return { calls, data: createLiveProvider(client, maps, createTestClock(0)) };
};

test("offered are only the projects it is not in and where this person may change the people, over all pages", async () => {
  const many = Array.from({ length: 300 }, (_, n) => ({ projectId: `prj_${n}`, title: `P${String(n).padStart(3, "0")}` }));
  const w = live((cap, input) => {
    if (cap === "projects.roles_of") return { roles: [{ projectId: "prj_0", title: "P000", role: "lead" }, { projectId: "prj_4", title: "P004", role: "member", archived: true }] };
    if (cap === "projects.list") return input.cursor ? { projects: many.slice(200) } : { projects: many.slice(0, 200), next: "200" };
    const items = input.items as { type: string; id: string }[];
    assert.ok(items.length <= 200, "not more than the Space takes in one call");
    return { items: items.map((x) => ({ ...x, level: ["prj_0", "prj_4", "prj_2", "prj_299"].includes(x.id) ? "manage" : "edit" })) };
  });
  assert.deepEqual(await readFree(w.data, AGENT), [{ id: "prj_2", name: "P002" }, { id: "prj_299", name: "P299" }]);
  assert.deepEqual(await w.data.get("team.in_projects", { id: AGENT }), { projects: [{ id: "prj_0", name: "P000" }] }, "an archived one is not named");
});

test("a list that can not be read says so, and adding makes the agent a member", async () => {
  const w = live((cap) => {
    if (cap === "projects.roles_of") throw new Error("down");
    return {};
  });
  assert.equal(await readFree(w.data, AGENT), "failed");
  await w.data.act("team.project_add", { id: AGENT, project: "prj_1" });
  const { cap, input } = w.calls.at(-1)!;
  assert.deepEqual([cap, input.projectId, input.principal, input.role], ["projects.members.set", "prj_1", AGENT, "member"]);
  assert.ok(input.idempotencyKey);
});

test("a long list of projects has a box to type a name in, and a short one does not", async () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ id: `p_${i}`, name: `Client ${i}` }));
  assert.doesNotMatch(projectsLine("Mira", [], true, true, many.slice(0, 8)), /Find a project/);
  // the real screen, with its list swapped for a long one: typing is heard by the screen itself
  const s = await about("sage");
  await s.click('.ln [data-k="project"]');
  await s.waitFor('[data-a="project-add"]');
  await s.page.locator(".mods").evaluate((el, html) => void (el.innerHTML = html), projectsLine("Mira", [], true, true, many).split('aria-label="Projects">')[1]!.replace(/<\/div>$/, ""));
  const names = () => s.page.locator('[data-a="project-add"]:not([hidden])').allInnerTexts();
  await s.page.locator(".mods .find").fill("  CLIENT 29");
  assert.deepEqual(await names(), ["Client 29", ...Array.from({ length: 10 }, (_, i) => `Client 29${i}`)]);
  await s.page.locator(".mods .find").fill("zzz");
  assert.deepEqual(await names(), []);
  assert.equal(await s.page.locator(".mods .none").isVisible(), true);
  await s.page.screenshot({ path: "/tmp/pj-find-none.png" });
  await s.page.locator(".mods .find").fill("9");
  await s.page.screenshot({ path: "/tmp/pj-find.png" });
  await s.page.close();
});
