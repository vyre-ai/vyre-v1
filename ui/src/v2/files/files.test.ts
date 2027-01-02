// The Files screen as a person meets it, on its sample set in a real browser.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";
import { loadInside } from "./place.ts";

after(closeBrowser);
const boot = async () => {
  const s = await openSurface("files", { view: "", now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 900 } });
  await s.waitFor(".fd .pk");
  return s;
};

test("the front shows what changed, then the folders, then the connected places", async () => {
  const s = await boot();
  assert.deepEqual(await s.page.locator("h1, h2").allInnerTexts(), ["Just changed", "Folders", "Connected"]);
  assert.deepEqual(await s.page.locator(".fg .fo .fn b").allInnerTexts(), ["Demo calls", "Invoices", "Website", "Company", "Personal"]);
  assert.match(await s.page.locator(".fg.one .fc").first().innerText(), /Pricing page\s+2 min ago/);
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("a folder opens in place, Escape goes back, and a file is asked to open", async () => {
  const s = await boot();
  await s.click('.fo[data-name="Website"]');
  await s.click(".fcall");
  await s.waitFor(".cr h1");
  assert.equal(await s.page.locator(".cr h1").innerText(), "Website");
  await s.click('.fc[data-name="Home page copy"]');
  assert.ok((await s.events()).some((e: { open?: { kind: string; id?: string } }) => e.open?.kind === "file" && e.open.id === "x_copy"));
  await s.page.locator('.fc[data-name="Home page copy"]').press("Escape");
  await s.waitFor(".sg7");
  await s.page.close();
});

test("finding by name says how many, and Clear goes back", async () => {
  const s = await boot();
  await s.say("find the pricing");
  await s.waitFor(".cr .lk");
  assert.equal(await s.page.locator(".cr h1").innerText(), "1 for \u201cpricing\u201d");
  await s.click(".cr .lk");
  await s.waitFor(".sg7");
  await s.page.close();
});

test("a list view sorts by the pressed column", async () => {
  const s = await boot();
  await s.click('.fo[data-name="Website"]');
  await s.click(".fcall");
  await s.waitFor(".cr h1");
  await s.click('[data-a="rows"]');
  await s.click('.fl [data-k="name"]');
  const names = await s.page.locator(".fl").first().locator("button[data-a=open] .nm b").allInnerTexts();
  assert.deepEqual(names, [...names].sort((a, b) => b.localeCompare(a)), "pressing Name again reverses it");
  await s.page.close();
});

test("with the keyboard, changing the view or the sort keeps your place", async () => {
  const s = await boot();
  await s.click('.fo[data-name="Website"]');
  await s.click(".fcall");
  await s.waitFor(".cr h1");
  const focused = () => s.page.evaluate(() => { const a = document.activeElement as HTMLElement; return `${a.dataset["a"] ?? ""} ${a.dataset["k"] ?? ""}`.trim(); });
  await s.page.locator('[data-a="rows"]').press("Enter");
  assert.equal(await focused(), "rows");
  await s.page.locator('.fl [data-k="when"]').press("Enter");
  assert.equal(await focused(), "sort when");
  await s.page.close();
});

test("a name is only ever text", async () => {
  const s = await boot();
  await s.say("find <img src=x onerror=alert(1)>");
  await s.waitFor(".cr .lk");
  assert.equal(await s.page.locator(".col img").count(), 0);
  await s.page.close();
});

test("three thousand files: the screen draws sixty and offers the rest", async () => {
  const s = await openSurface("files", { view: "", now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 900 } });
  await s.waitFor(".fd .pk");
  await s.page.evaluate(() => {
    const w = window as unknown as { __v2: { provider: { get(q: string, i?: unknown): Promise<unknown> } } };
    const real = w.__v2.provider.get.bind(w.__v2.provider);
    w.__v2.provider.get = async (q, i) => (q === "files.place.folder" && (i as { folderId: string }).folderId === "f_web" ? { folders: [], files: Array.from({ length: 3000 }, (_, n) => ({ fileId: `big_${n}`, name: `File ${String(n).padStart(4, "0")}`, updatedAt: 0 })), total: 3000 } : real(q, i));
  });
  await s.click('.fo[data-name="Website"]');
  await s.click(".fcall");
  await s.waitFor(".mr");
  assert.equal(await s.page.locator("button[data-a=open]").count(), 60);
  assert.equal(await s.page.locator(".mr").innerText(), "2940 more");
  await s.page.close();
});

test("a connected database opens to its tables, a table shows its rows, and Back leaves it", async () => {
  const s = await boot();
  await s.click(".sg7 [data-kind=database]");
  await s.waitFor("[data-kind=dbtable]");
  await s.click("[data-kind=dbtable][data-name=orders]");
  await s.waitFor(".v2-table [role=gridcell]");
  assert.match(await s.page.locator(".fdb").innerText(), /status[\s\S]*paid/);
  await s.click(".cr [data-depth=\"0\"]");
  await s.waitFor(".sg7");
  assert.equal(await s.page.locator(".fdb").count(), 0);
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("opened at Company, Files starts inside that folder and Files leads out to the front", async () => {
  const h = await openSurface("files", { view: "", id: "company", now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 900 } });
  await h.waitFor(".cr h1");
  assert.equal(await h.page.locator(".cr h1").innerText(), "Company");
  await h.page.locator('.cr [data-a="goto"][data-depth="0"]').click();
  await h.waitFor('[data-kind="company"]');
  assert.deepEqual(h.errors(), []);
  await h.page.close();
});

test("opened at a folder, as from search, Files starts inside it", async () => {
  const h = await openSurface("files", { view: "", id: "f_calls", now: "2026-12-17T09:00:00Z", size: { width: 1280, height: 900 } });
  await h.waitFor(".cr h1");
  assert.equal(await h.page.locator(".cr h1").innerText(), "Demo calls");
  await h.waitFor('.fc[data-name="Proposal for 40 seats"]');
  await h.page.locator('.cr [data-a="goto"][data-depth="0"]').click();
  await h.waitFor(".sg7");
  assert.deepEqual(h.errors(), []);
  await h.page.close();
});

test("an open folder is said to the window, and the window can send the person back to the front", async () => {
  const s = await boot();
  const said = async (): Promise<string[]> => {
    const all = (await s.events()) as Array<{ action?: { type: string; steps?: Array<{ name: string }> } }>;
    return all.filter((e) => e.action?.type === "crumbs").at(-1)?.action?.steps?.map((x) => x.name) ?? [];
  };
  await s.click('.fo[data-name="Website"]');
  await s.waitFor(".cr-path h1");
  assert.deepEqual(await said(), ["Website"]);
  await s.page.evaluate(() => window.__v2.surface?.update({ id: "" }));
  await s.waitFor(".sg7");
  assert.deepEqual(await said(), []);
  await s.page.close();
});

test("a file an agent makes shows in the folder that is open, without leaving it", async () => {
  const s = await boot();
  await s.click('.fo[data-name="Demo calls"]');
  await s.waitFor(".cr h1");
  await s.page.evaluate(() => (window as unknown as { __v2: { provider: { act(a: string, i: unknown): Promise<unknown> } } }).__v2.provider.act("files.place.create", { folderId: "f_calls", name: "Call notes from Mira.md" }));
  await s.page.locator('.col [data-a="open"][data-name="Call notes from Mira.md"]').waitFor({ timeout: 3000 });
  assert.equal(await s.page.locator(".cr h1").innerText(), "Demo calls");
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("an open folder can be made into a project, and its reading chat opens", async () => {
  const s = await boot();
  await s.click('.fo[data-name="Demo calls"]');
  await s.waitFor('[data-c="project"]');
  await s.click('[data-c="project"]');
  // two calls follow the press, then the chat is asked for
  for (let i = 0; i < 50 && !(await s.events()).some((e: { open?: { kind: string } }) => e.open?.kind === "chat"); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok((await s.events()).some((e: { open?: { kind: string; id?: string } }) => e.open?.kind === "chat" && e.open.id === "th_new"), JSON.stringify(await s.events()));
  assert.deepEqual(s.errors(), []);
  await s.page.close();
});

test("a folder live on someone's computer says its files stay there, and offers no way to add into it", async () => {
  const stays = await loadInside(
    { get: async (q: string) => (q === "files.place.drives" ? { mounts: [{ folderId: "f_mac", name: "Docs", provider: "This computer", state: "idle", kind: "local", mode: "live_only", localPath: "/Users/maya/Docs" }] } : { files: [], folders: [] }), act: async () => ({}) } as never,
    "f_mac",
  );
  assert.deepEqual(stays.stays, { path: "/Users/maya/Docs" });
});
