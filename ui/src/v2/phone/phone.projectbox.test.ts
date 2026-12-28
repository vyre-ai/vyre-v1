// A project's list of chats has the message box: a new project has somewhere to write, and what is sent starts a chat in that project.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { sendFiles } from "./send.ts";
import type { SurfaceCtx } from "../shell/types.ts";

after(closeBrowser);

test("the list of a project's chats has a box, and what is sent from it opens a chat in that project", async () => {
  const s = await openSurface("phone", { view: "threads", id: "calls", start: ["list"], theme: "light", size: { width: 390, height: 844 } });
  await s.waitFor(".tl3");
  const p = s.page as unknown as Page;
  await p.fill("textarea[data-in=draft]", "Plan the first week");
  await p.click(".cm [data-a=send]");
  await p.waitForFunction(() => (globalThis as unknown as { __v2: { events: { open?: { id?: string } }[] } }).__v2.events.some((e) => e.open?.id === "calls:new-calls"), undefined, { timeout: 5000 });
  await p.close();
});

test("files sent from that box go to a chat in the project, not to the Assistant", async () => {
  const acts: [string, unknown][] = [];
  const opened: unknown[] = [];
  const data = {
    get: async (q: string) => (q === "phone.record" ? { name: "Reminders", lead: "agt_1" } : null),
    act: async (a: string, i: unknown) => (acts.push([a, i]), a === "phone.newThread" ? { id: "th_new" } : { ok: true }),
  };
  const ctx = { id: "prj_1", now: () => 1, data, onOpen: (t: unknown) => opened.push(t) } as unknown as SurfaceCtx;
  await sendFiles({ ctx: () => ctx, view: () => "threads", still: () => true, failed: () => undefined }, { text: "see this", key: "k1", files: [], onStored: () => undefined });
  assert.deepEqual(acts.map(([a]) => a), ["phone.newThread", "phone.say"]);
  assert.equal((acts[1]![1] as { thread: string }).thread, "prj_1:th_new");
  assert.deepEqual(opened, [{ kind: "thread", id: "prj_1:th_new" }]);
});
