// The prototype's own click-through checks for next-library, run headless on the sample provider: the sentence, the stream, search, each kind, a table in place.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { openSurface, closeBrowser, type Harness } from "./test-compat.ts";
import { age } from "./bits.ts";

const dir = import.meta.dirname;
after(closeBrowser);
const open = async (o: Parameters<typeof openSurface>[1] = {}): Promise<Harness> => {
  const h = await openSurface(dir, o);
  h.page.setDefaultTimeout(4000);
  return h;
};
const text = (h: Harness, sel: string): Promise<string> => h.page.locator(sel).first().innerText();
const count = (h: Harness, sel: string): Promise<number> => h.page.locator(sel).count();
const ok = (h: Harness): void => assert.deepEqual(h.errors, [], "no page errors");

test("ages use one scale: min, h, Yesterday, d, w", () => {
  assert.equal(age(0), "Now");
  assert.equal(age(2), "2 min");
  assert.equal(age(190), "3 h");
  assert.equal(age(1500), "Yesterday");
  assert.equal(age(3 * 1440), "3 d");
  assert.equal(age(20 * 1440), "2 w");
});

test("the plain page: one sentence with pressable numbers, then what the team touched today under project names", async () => {
  for (const theme of ["light", "dark"] as const) {
    const h = await open({ theme });
    await h.ready();
    const s = await text(h, ".lb-s");
    assert.ok(s.startsWith("Northwind holds 231 files in 5 places, 6 tables, 13 automations, 6 apps your agents built, 17 keys and logins and 6 calls."), s);
    assert.ok(s.includes("follow 9 skills and use 11 connectors"));
    assert.equal(await count(h, ".lb-n"), 8);
    assert.equal(await count(h, ".lb-body .lb-g .lb-row"), 14 + 4);
    assert.equal(await count(h, ".lb-gh"), 6);
    assert.equal(await h.page.evaluate(() => document.querySelector(".v2")!.classList.contains("dark")), theme === "dark");
    ok(h);
    await h.close();
  }
});

test("one of a thing is said in the singular, and Use it updates the numbers", async () => {
  const h = await open();
  await h.ready();
  await h.page.evaluate(() => {
    type Prov = { get: (q: string, i?: unknown) => Promise<unknown>; act: (n: string, i?: unknown) => Promise<unknown> };
    const w = window as unknown as { __v2: { provider: Prov; surface: { update(c: object): void } } };
    const p = w.__v2.provider;
    const get = p.get.bind(p);
    const send = p.act.bind(p);
    let used = 0;
    p.act = async (n, i) => { if (n === "library.use-template") used++; return send(n, i); };
    p.get = async (q, i) => {
      const v = await get(q, i);
      if (q === "library.files.total" || q === "library.places" || q === "library.conns") return 1;
      if (q === "library.items.learned") return [];
      if (q === "library.items.loops") return (v as unknown[]).slice(0, 1 + used);
      return q.startsWith("library.items.") ? (v as unknown[]).slice(0, 1) : v;
    };
    w.__v2.surface.update({ data: p });
  });
  await h.page.waitForFunction(() => document.querySelector(".lb-s")?.textContent?.includes("1 file "));
  assert.equal(
    await text(h, ".lb-s"),
    "Northwind holds 1 file in 1 place, 1 table, 1 automation, 1 app your agents built, 1 key or login and 1 call. Its agents follow 1 skill and use 1 connector.",
  );
  const also = await text(h, ".lb-body");
  for (const want of ["1 session", "1 folder", "1 automation template", "1 email design", "1 document or template"]) assert.ok(also.includes(want), want + " in " + also);
  await h.page.locator('.lb-row[data-k="templates"]').click();
  await h.page.locator(".lb-act").first().click();
  await h.page.waitForFunction(() => document.querySelector(".lb-s")?.textContent?.includes("2 automations"));
  ok(h);
  await h.close();
});

test("a press on a stream row tells the shell what to open", async () => {
  const h = await open();
  await h.ready();
  await h.page.locator('.lb-row[data-oid="pricing.md"]').click();
  assert.deepEqual((await h.log()).at(-1), { kind: "open", v: { kind: "file", id: "pricing.md" } });
  await h.page.locator('.lb-row[data-oid="leads"]').click();
  assert.deepEqual((await h.log()).at(-1)?.v, { kind: "data", view: "table", id: "leads" });
  await h.page.locator('.lb-row[data-oid="rw"]').click();
  assert.deepEqual((await h.log()).at(-1)?.v, { kind: "running", id: "rw" });
  await h.page.locator('.lb-gh[data-oid="calls"]').click();
  assert.deepEqual((await h.log()).at(-1)?.v, { kind: "project", id: "calls" });
  ok(h);
  await h.close();
});

test("search: results are grouped by kind with a count, five a group, Show more adds the rest; Everything goes back", async () => {
  const h = await open();
  await h.ready();
  assert.equal(await h.page.evaluate(() => (window as unknown as { __surface: { say(t: string): boolean } }).__surface.say("email")), true);
  assert.equal(await text(h, ".lb-lab"), "Results");
  assert.ok((await count(h, ".lb-gh.plain")) >= 2);
  assert.ok((await text(h, ".lb-body")).includes("email-v3.md"));
  await h.page.evaluate(() => (window as unknown as { __surface: { say(t: string): boolean } }).__surface.say("replies"));
  const first = await count(h, ".lb-row");
  assert.ok(first > 0);
  await h.page.locator(".lb-ln[data-a=all]").click();
  assert.equal(await count(h, ".lb-gh:not(.plain)"), 6);
  ok(h);
  await h.close();
});

test("search finds by what is inside a thing and says why; a sentence that names a thing offers to open it with the right agent", async () => {
  const h = await open({ start: ["q=tidewater"] });
  await h.ready();
  const body = await text(h, ".lb-body");
  assert.ok(body.includes("tidewater in the details") || body.includes("tidewater in the text") || body.includes("tidewater in the sender"), body);
  await h.close();
  const t = await open({ start: ["q=pricing.md what changed?"] });
  await t.ready();
  assert.equal(await text(t, ".lb-thing"), "Open pricing.md and ask Mira: what changed?");
  await t.page.locator(".lb-thing").click();
  assert.deepEqual((await t.log()).at(-1)?.v, { type: "thing", id: "pricing", text: "pricing.md what changed?" });
  ok(t);
  await t.close();
});

test("a search with no match offers the closest names, then Ask Sage", async () => {
  const h = await open({ start: ["q=custmers"] });
  await h.ready();
  assert.ok((await text(h, ".lb-note")).startsWith("Nothing is called “custmers”"));
  assert.ok((await text(h, ".lb-body")).includes("Customers"));
  await h.close();
  const n = await open({ start: ["q=zzzqq"] });
  await n.ready();
  await n.page.locator(".lb-none .lb-ln").click();
  assert.deepEqual((await n.log()).at(-1)?.v, { type: "ask", text: "Find zzzqq" });
  ok(n);
  await n.close();
});

test("a number opens its kind in place; pressing it again closes it", async () => {
  const h = await open();
  await h.ready();
  await h.page.locator('.lb-n[data-k="loops"]').click();
  assert.equal(await text(h, ".lb-lab"), "Automations");
  assert.ok((await count(h, ".lb-host .lb-row")) >= 12);
  assert.equal(await count(h, ".lb-ex"), 2, "exact steps on two loops");
  await h.page.locator('.lb-n[data-k="loops"]').click();
  assert.equal(await count(h, ".lb-host"), 0);
  await h.page.locator('.lb-n[data-k="vault"]').click();
  assert.equal(await text(h, ".lb-lab"), "Keys and logins");
  await h.page.locator('.lb-row[data-oid="stripe"]').click();
  assert.deepEqual((await h.log()).at(-1)?.v, { kind: "vault", id: "stripe" });
  ok(h);
  await h.close();
});

test("calls and skills are listed in the Library itself; only Apps learned leads elsewhere", async () => {
  const h = await open();
  await h.ready();
  for (const k of ["calls", "skills"]) {
    await h.page.locator(`.lb-n[data-k="${k}"]`).click();
    assert.ok((await count(h, ".lb-body .lb-g .lb-row")) > 0, k);
    await h.page.locator(".lb-ln[data-a=all]").click();
  }
  assert.equal((await h.log()).filter((x) => x.kind === "open").length, 0, "nothing was opened");
  assert.equal(await count(h, ".lb-n[data-k=conns]"), 0, "there is no screen of connectors, so their number is not pressed");
  ok(h);
  await h.close();
});

test("tables open inside the Library from the data surface: the list, then one table, and the Tables crumb goes back", async () => {
  const h = await open();
  await h.ready();
  await h.page.locator('.lb-n[data-k="tables"]').click();
  await h.page.waitForSelector(".lb-host .dt-lr");
  assert.equal(await count(h, ".lb-host .dt-lr"), 8);
  await h.page.locator('.lb-host .dt-lr[data-k="customers"]').click();
  await h.page.waitForSelector(".lb-host .tb-tr[data-id]");
  assert.equal(await count(h, ".lb-sep"), 1);
  assert.equal((await h.log()).filter((x) => x.kind === "open").length, 0, "a table stays inside");
  await h.page.locator(".lb-ln.r[data-a=tables]").click();
  await h.page.waitForSelector(".lb-host .dt-lr");
  await h.page.locator('.lb-host .dt-lr[data-k="leads"]').click();
  assert.deepEqual((await h.log()).at(-1)?.v, { kind: "data", id: "leads" }, "Leads goes out to the shell");
  ok(h);
  await h.close();
});

test("the files kind mounts the places files live", async () => {
  const h = await open({ start: ["kind=files"] });
  await h.ready();
  await h.page.waitForSelector(".lb-host [class^=dt-]");
  assert.equal(await text(h, ".lb-lab"), "Files");
  ok(h);
  await h.close();
});

test("skills: share with the Space is a press that is remembered and sent", async () => {
  const h = await open({ start: ["kind=skills"] });
  await h.ready();
  assert.equal(await count(h, ".lb-r2"), 9);
  const third = h.page.locator('.lb-act[data-id="s3"]');
  assert.equal(await third.innerText(), "Share with the Space");
  await third.click();
  assert.equal(await h.page.locator('.lb-act[data-id="s3"]').innerText(), "Shared with the Space");
  assert.deepEqual((await h.acts()).at(-1), { a: "library.share-skill", input: { id: "s3", on: true } });
  assert.deepEqual((await h.log()).at(-1)?.v, { type: "share-skill", id: "s3", on: true });
  ok(h);
  await h.close();
});

test("loop templates and documents: Use it, and Fill from a record", async () => {
  const h = await open({ start: ["kind=templates"] });
  await h.ready();
  assert.equal(await count(h, ".lb-r2"), 6);
  await h.page.locator('.lb-act[data-id="t3"]').click();
  assert.equal(await text(h, ".lb-act.done"), "Set up by Mira");
  await h.close();
  const d = await open({ start: ["fill=d1"] });
  await d.ready();
  assert.equal(await count(d, ".lb-w"), 3);
  await d.page.locator('.lb-w[data-r="Dana Kim"]').click();
  assert.equal(await text(d, ".lb-act.done"), "Filled for Dana Kim, waiting for your OK");
  assert.deepEqual((await d.acts()).at(-1), { a: "library.fill", input: { id: "d1", record: "Dana Kim" } });
  ok(d);
  await d.close();
});


test("a template that names nobody says only that it is set up", async () => {
  const h = await open({ start: ["kind=templates"] });
  await h.ready();
  await h.page.evaluate(() => {
    type Prov = { get: (q: string, i?: unknown) => Promise<unknown> };
    const w = window as unknown as { __v2: { provider: Prov; surface: { update(c: object): void } } };
    const p = w.__v2.provider;
    const get = p.get.bind(p);
    p.get = async (q, i) => {
      const v = await get(q, i);
      if (q === "library.items.templates" && Array.isArray(v)) return (v as Array<{ who?: string }>).map(({ who: _, ...t }) => t);
      return v;
    };
    w.__v2.surface.update({ data: p });
  });
  await h.page.locator('.lb-act[data-id="t3"]').click();
  assert.equal(await text(h, ".lb-act.done"), "Set up");
  ok(h);
  await h.close();
});

test("text from data is text: markup in a name is shown, never run", async () => {
  const h = await open({ start: ["q=img"] });
  await h.ready();
  await h.page.evaluate(() => {
    type Prov = { get: (q: string, i?: unknown) => Promise<unknown> };
    const w = window as unknown as { __v2: { provider: Prov; surface: { update(c: object): void } } };
    const p = w.__v2.provider;
    const get = p.get.bind(p);
    p.get = async (q, i) => {
      const v = (await get(q, i)) as Array<{ name: string }>;
      if (q === "library.items.files" && Array.isArray(v)) v.forEach((f: { name: string }) => { f.name = '<img src=x onerror="window.__pwned=1">' });
      return v;
    };
    w.__v2.surface.update({ data: p });
  });
  await h.page.waitForFunction(() => document.querySelector(".v2")!.textContent!.includes("<img src=x"));
  assert.equal(await count(h, ".lb-body img"), 0);
  assert.equal(await h.page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned), undefined);
  ok(h);
  await h.close();
});

test("with no keys yet, the 0 opens the Vault itself, where the first key is added", async () => {
  const h = await open();
  await h.ready();
  await h.page.evaluate(() => {
    type Prov = { get: (q: string, i?: unknown) => Promise<unknown> };
    const w = window as unknown as { __v2: { provider: Prov; surface: { update(c: object): void } } };
    const p = w.__v2.provider;
    const get = p.get.bind(p);
    p.get = async (q, i) => (q === "library.items.vault" ? [] : get(q, i));
    w.__v2.surface.update({ data: p });
  });
  await h.page.waitForFunction(() => document.querySelector(".lb-n[data-k=vault]")?.textContent === "0");
  await h.page.locator(".lb-n[data-k=vault]").click();
  assert.deepEqual((await h.log()).at(-1)?.v, { kind: "vault" });
  ok(h);
  await h.close();
});

test("Use it refused says why on that row, and the button stays", async () => {
  const h = await open();
  await h.ready();
  await h.page.evaluate(() => {
    type Prov = { act: (n: string, i?: unknown) => Promise<unknown> };
    const w = window as unknown as { __v2: { provider: Prov; surface: { update(c: object): void } } };
    const p = w.__v2.provider;
    const send = p.act.bind(p);
    p.act = async (n, i) => {
      if (n === "library.use-template") throw Object.assign(new Error("no"), { sentence: "Enter a license code to do this." });
      return send(n, i);
    };
    w.__v2.surface.update({ data: p });
  });
  await h.page.locator('.lb-row[data-k="templates"]').click();
  const row = h.page.locator(".lb-r2", { has: h.page.locator(".lb-act:not(.done)") }).first();
  await row.locator(".lb-act").click();
  await h.page.waitForFunction(() => document.querySelector(".v2-library")?.textContent?.includes("Enter a license code to do this."));
  assert.ok((await h.page.locator(".lb-act:not(.done)").count()) > 0, "the button is still there");
  ok(h);
  await h.close();
});

test("the window's path is told which kind is open, and pressing Library goes back to everything", async () => {
  const h = await open();
  await h.ready();
  await h.page.locator(".lb-n").first().click();
  const way = (): Promise<unknown> => h.page.evaluate(() => (window as unknown as { __v2: { surface: { way(id: string): void } } }).__v2.surface.way(""));
  assert.equal(await count(h, '.lb-slot [data-a="all"]'), 1);
  await way();
  assert.equal(await count(h, '.lb-slot [data-a="all"]'), 0);
  ok(h);
  await h.close();
});
