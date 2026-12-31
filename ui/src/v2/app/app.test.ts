// Gallery, build and site, on the sample provider with no browser.
import test from "node:test";
import assert from "node:assert/strict";
import { createModel } from "./model.ts";
import { findLogs, sampleData } from "./sample.ts";
import type { Site } from "./queries.ts";
import { open, text } from "./testkit.ts";

test("the gallery: seven cards, each with what it is for, who built it and when it was used; a hosted app is one card, not a Sites row", async () => {
  const { m } = await open("gallery");
  const h = m.html(), t = text(h);
  assert.equal((h.match(/class="gl-c"/g) ?? []).length, 7);
  for (const n of ["Outreach", "Price watch", "Customer replies", "Invoice run", "Northwind website", "Email designs", "Demo request form"]) assert.ok(t.includes(n), n);
  assert.match(t, /Book 10 demo calls with clinic owners Built by Mira/);
  assert.match(t, /Hosted by Vyre, last deployed today 11:20/);
  assert.doesNotMatch(t, /\bSites\b|\bForms\b/);
});

test("an app card goes to the app, the Live word goes to its page, and describing a need drafts a proposal card", async () => {
  const { m, press, opened, actions } = await open("gallery");
  await press("app", { id: "pricewatch" });
  assert.deepEqual(opened.at(-1), { kind: "app", id: "pricewatch" });
  await press("xsite", { id: "outreach" });
  assert.deepEqual(opened.at(-1), { kind: "site", id: "outreach" });
  assert.equal(m.say("watch the three rival price pages every morning"), true);
  await m.settle();
  assert.match(text(m.html()), /Drafting a proposal watch the three rival price pages every morning/);
  assert.deepEqual(actions.at(-1), { type: "describe", text: "watch the three rival price pages every morning" });
  await press("newapp");
  assert.deepEqual(opened.at(-1), { kind: "app", id: "new", start: ["build"] });
});

test("a site card opens in place with five sentences, the last three changes, and closes", async () => {
  const { m, press } = await open("gallery", { start: ["gcard=site"] });
  let t = text(m.html());
  assert.match(t, /Northwind website The public site, live at northwind\.co Built by Mira/);
  assert.match(t, /It lives at northwind\.co\./);
  assert.match(t, /Last deployed wed 3 dec, 14:02/i);
  await press("sropen", { k: "deploys" });
  assert.match(text(m.html()), /Added the demo request form Live now/);
  await press("xback", { id: "v13" });
  assert.match(text(m.html()), /Version 13 is live again\. The newer versions are kept/);
  await press("gclose");
  t = text(m.html());
  assert.doesNotMatch(t, /It lives at/);
});

test("a form card shows its address and its last three requests", async () => {
  const { m } = await open("gallery", { start: ["gcard=form"] });
  const t = text(m.html());
  assert.match(t, /northwind\.co\/demo/);
  assert.match(t, /The last three requests Today 09:12 Request from Lantern Hill Dental/);
});

test("build: the proposal lists data, four screens, logic and a skill, and Build it runs seven steps to Open Outreach", async () => {
  const { m, press, data, opened, actions } = await open("build");
  let t = text(m.html());
  assert.match(t, /Outreach An app for “Book 10 demo calls with clinic owners”/);
  assert.match(t, /Uses Leads in Records, 318 rows/);
  assert.match(t, /Pipeline Leads Replies Numbers/);
  assert.match(t, /About 2 minutes\. Nothing leaves Vyre\./);
  await press("buildit");
  assert.deepEqual(actions.at(-1), { type: "build" });
  assert.match(text(m.html()), /Building it now/);
  assert.match(text(m.html()), /Making the table fields/);
  for (let i = 0; i < 7; i++) { data.step(); await m.settle(); }
  t = text(m.html());
  assert.match(t, /Built it/);
  assert.match(t, /Open Outreach Ready for the goal/);
  await press("openapp");
  assert.deepEqual(opened.at(-1), { kind: "app", id: "outreach" });
});

test("build tokens: building shows a started build and built shows the finished one", async () => {
  const a = await open("build", { start: ["building"] });
  assert.match(text(a.m.html()), /Building it now/);
  const b = await open("build", { start: ["built"] });
  assert.match(text(b.m.html()), /Open Outreach/);
});

test("the site page: one sentence for the address, who deployed which version and how long it has been up, each word pressable", async () => {
  const { m, press, opened } = await open("site");
  assert.match(text(m.html()), /northwind\.co is live\. Mira deployed version 14 on 3 Dec at 14:02, and the site has been up for 9 days\./);
  await press("xsvaddr"); await press("xsvagent");
  assert.deepEqual(opened, [{ kind: "url", id: "https://northwind.co" }, { kind: "agent", id: "mira" }]);
  await press("xsvopen", { k: "deploys" });
  assert.match(text(m.html()), /Version 14, Wed 3 Dec, 14:02 Mira added the demo request form Live now/);
});

test("the live site and its preview: the preview's changes are marked on the page, review lists before and after, Make it live makes version 15", async () => {
  const { m, press, actions } = await open("site");
  assert.match(text(m.html()), /Showing the live site\. The preview has 2 changes: the hero line and the price strip\./);
  assert.doesNotMatch(m.html(), /sw-l/);
  await press("xsvmode", { m: "preview" });
  assert.match(text(m.html()), /Showing the preview, with 2 changes marked: the hero line and the price strip\./);
  assert.equal((m.html().match(/class="sw-l">Changed/g) ?? []).length, 2);
  await press("xsvrev");
  assert.match(text(m.html()), /If you make it live, visitors see this/);
  assert.match(text(m.html()), /Text reminders that keep patients coming back\. Fewer no-shows, without calling anyone\./);
  await press("xsvlive");
  const t = text(m.html());
  assert.match(t, /northwind\.co is live\. Mira deployed version 15 just now/);
  assert.match(t, /Showing the live site\. Nothing is waiting in a preview\./);
  assert.deepEqual(actions.at(-1), { type: "change", text: "Site: make the preview live", app: "website" });
});

test("Not now leaves the preview as it was and goes back to the live site", async () => {
  const { m, press } = await open("site", { start: ["review"] });
  await press("xsvnot");
  assert.match(text(m.html()), /Showing the live site\. The preview has 2 changes/);
});

test("asking for a change always lands in the preview, never live", async () => {
  const { m, data, actions } = await open("site");
  m.say("make the hero line shorter"); await m.settle();
  const t = text(m.html());
  assert.match(t, /Mira shortened the hero line to “Fewer no-shows\.” in the preview\./);
  assert.match(t, /Showing the preview/);
  assert.deepEqual(data.log.at(-1)?.a, "site.ask");
  assert.deepEqual(actions.at(-1), { type: "change", text: "make the hero line shorter", app: "website" });
  const live = ((await data.get("site.get", { id: "website" })) as Site).live;
  assert.equal(live?.hero, "Text reminders that keep patients coming back.");
});

test("a failed deploy says where it stopped, what happened, what stayed live, and three ways forward with Mira's pick first", async () => {
  const { m, press } = await open("site", { failed: true });
  let t = text(m.html());
  assert.match(t, /Version 15 did not go live\. See why/);
  assert.match(t, /Version 15 failed at 12:04\. Version 14 is still live\./);
  await press("xsvopen", { k: "deploys" });
  t = text(m.html());
  assert.match(t, /Where it stopped\. Version 15, today 12:04, at the build, step 3 of 5\./);
  assert.match(t, /What happened\. The new menu links to \/plans\/compare/);
  assert.match(t, /What stayed live\. Version 14 is still live and nobody saw anything change\./);
  assert.ok(t.indexOf("Let Mira add the page and deploy again") < t.indexOf("Go back to an older version"));
  assert.ok(t.indexOf("Go back to an older version") < t.indexOf("Leave it for now"));
  t = text(await press("xfix"));
  assert.match(t, /Mira added the page\. Version 15 went live at 12:09\./);
  assert.doesNotMatch(t, /did not go live/);
});

test("going back to an older version says the newer ones are kept", async () => {
  const { m, press } = await open("site", { start: ["deploys"] });
  await press("xsvback", { id: "v12" });
  const t = text(m.html());
  assert.match(t, /northwind\.co is live on version 12\. You went back to it just now, and the newer ones are kept\./);
  assert.match(t, /Version 12 is live again\. The newer versions are kept/);
});

test("logs are found by describing them, and an empty find says so", async () => {
  const { m, press } = await open("site", { start: ["logs"] });
  let t = text(m.html());
  assert.match(t, /Found 2 lines\./);
  assert.equal(findLogs("the slow errors").length, 0);
  m.type("logq", "the slow errors");
  await press("xlogq");
  t = text(m.html());
  assert.match(t, /Nothing like that in the last 7 days\./);
});

test("variables: four, two secrets, one expiring in amber; a plain value is edited in place and lands in the preview; a secret is never shown", async () => {
  const { m, press, data, actions } = await open("site", { start: ["vars"] });
  let t = text(m.html());
  assert.match(t, /It uses 4 variables\. Two are secrets, and STRIPE_PUBLIC_KEY expires in 6 days\./);
  assert.match(m.html(), /class="amb">STRIPE_PUBLIC_KEY expires in 6 days/);
  assert.match(t, /MAIL_SERVICE_KEY Hidden, held in the Vault/);
  assert.match(t, /hello@northwind\.example/);
  assert.doesNotMatch(m.html(), /data-act="xvshow"|data-act="xvcopy"/, "no Show or Copy of a secret in this slice");
  await press("xvedit", { n: "ANALYTICS_ID" });
  assert.match(m.html(), /data-vedit/);
  m.type("var", "NW-9000");
  await press("xvsave");
  t = text(m.html());
  assert.match(t, /NW-9000/);
  assert.match(t, /It lands in the preview, not on the live site\./);
  assert.deepEqual(data.log.at(-1), { a: "site.var", input: { id: "website", name: "ANALYTICS_ID", value: "NW-9000" } });
  assert.deepEqual(actions.at(-1), { type: "change", text: "Site: change ANALYTICS_ID", app: "website" });
  await press("xvaultfor");
});

test("a secret's value is not in anything the sample hands the surface", async () => {
  const { data } = await open("site");
  const site = (await data.get("site.get", { id: "website" })) as Site;
  for (const v of site.vars.filter((x) => x.secret)) assert.equal(v.val, undefined, v.n);
  assert.doesNotMatch(JSON.stringify(site), /pk_live|mk_live|sk_live/);
});

test("an app's page names who can open it and says a variable takes effect at the next deploy", async () => {
  const { m } = await open("site", { id: "outreach", start: ["vars"] });
  const t = text(m.html());
  assert.match(t, /outreach\.northwind\.app is live\. Mira deployed version 9 3 min ago, and it has been up for 11 days\./);
  assert.match(t, /Jordan, Priya and Sam can open it\. Anyone else asks first\./);
  assert.match(t, /It takes effect at the next deploy\./);
  assert.match(t, /This page is not drawn here|Outreach/);
});

test("a page the surface cannot draw offers the address instead of drawing anything", async () => {
  const data = sampleData();
  const real = data.get;
  data.get = (async (q: string, i?: unknown) => { const r = await real(q, i); if (q === "site.get") (r as Site).live = null; return r; }) as typeof data.get;
  const { m, press, opened } = await open("site", { data });
  assert.match(text(m.html()), /This page is not drawn here\. Open northwind\.co/);
  assert.doesNotMatch(m.html(), /<iframe/);
  await press("xsvaddr");
  assert.deepEqual(opened, [{ kind: "url", id: "https://northwind.co" }]);
});

test("nothing from data becomes markup: a hostile app name, address, log line and variable stay text", async () => {
  const evil = `<img src=x onerror=alert(1)><script>alert(2)</script>`;
  const data = sampleData();
  const real = data.get;
  data.get = (async (q: string, i?: unknown) => {
    const r = (await real(q, i)) as Record<string, unknown>;
    if (q === "apps.list") for (const a of r as unknown as { name: string; for: string }[]) { a.name = evil; a.for = evil; }
    if (q === "site.get") { const s = r as unknown as Site; s.addr = evil; s.deploys.forEach((d) => { d.t = evil; }); s.vars.forEach((v) => { v.n = evil; v.what = evil; }); s.live!.hero = evil; }
    if (q === "site.logs") for (const l of r as unknown as { x: string }[]) l.x = evil;
    return r;
  }) as typeof data.get;
  for (const [view, start] of [["gallery", ["gcard=site", "deploys"]], ["site", ["deploys", "logs", "vars", "preview"]]] as [string, string[]][]) {
    const { m, press } = await open(view, { data, start });
    await press("xlogq");
    assert.doesNotMatch(m.html(), /<img|<script/, view);
  }
});

test("two mounts share nothing, a failed load says so in words, and every icon button is labelled", async () => {
  const a = await open("site"), b = await open("site");
  await a.press("xsvlive");
  assert.match(text(a.m.html()), /Nothing is waiting in a preview/);
  assert.match(text(b.m.html()), /The preview has 2 changes/);
  const data = sampleData();
  const real = data.get;
  data.get = (async () => { throw new Error("boom"); }) as typeof data.get;
  const m = createModel({ data, onAction: () => undefined, onOpen: () => undefined, changed: () => undefined }, { view: "gallery" });
  await m.settle();
  assert.match(text(m.html()), /This could not be loaded\. Nothing was changed\./);
  assert.doesNotMatch(m.html(), /boom/);
  assert.match(m.html(), /data-act="reload">Try again</);
  data.get = real;
  await m.press("reload", {});
  await m.settle();
  assert.doesNotMatch(text(m.html()), /could not be loaded/);
  const g = await open("gallery", { start: ["gcard=site"] });
  for (const btn of g.m.html().match(/<button class="[^"]*ap-ib[^"]*"[^>]*>/g) ?? []) assert.match(btn, /aria-label="[^"]+"/);
});

test("the stylesheet is scoped under .v2-app, uses the shared tokens and holds no colour of its own", async () => {
  const { readFileSync } = await import("node:fs");
  const css = ["app", "app-views", "app-deals", "app-site"].map((n) => readFileSync(new URL(`./${n}.css`, import.meta.url), "utf8")).join("\n");
  const rules = css.split("}").map((r) => r.split("{")[0] ?? "").filter((sel) => sel.trim() && !sel.includes("@") && !sel.trim().startsWith("/*") && !/^\s*(from|to|[0-9.]+%)\s*,?\s*$/.test(sel));
  for (const sel of rules) for (const part of sel.split(",")) assert.ok(part.includes(".v2-app"), "unscoped selector: " + part.trim());
  // the only fixed colours are in the drawn visitor page (.sw), its frame (.sp-fr) and a fallback inside var(): a visitor's page is not Vyre's chrome
  const loose = css.split("}").filter((r) => /#[0-9a-fA-F]{3,8}\b/.test(r) && !/\.sw|\.sp-fr|var\(--vf-c-line,#/.test(r));
  assert.deepEqual(loose, []);
});

/* ---------- Deals, Flow, Calendar ---------- */

test("the site address opens only when the shared safeHref accepts it", async () => {
  for (const [addr, n] of [["northwind.co", 1], ["user:pw@evil.example", 0], ["", 0]] as [string, number][]) {
    const data = sampleData(); const real = data.get;
    data.get = (async (q: string, i?: unknown) => { const r = await real(q, i); if (q === "site.get") (r as Site).addr = addr; return r; }) as typeof data.get;
    const { press, opened } = await open("site", { data });
    await press("xsvaddr");
    assert.equal(opened.length, n, addr);
  }
});

test("the registry's exports: `sample` answers every name it asks, and `maps` maps each name to one capability", async () => {
  const { sample } = await import("./sample.ts");
  const { maps } = await import("./live.ts");
  for (const n of ["apps.list", "site.get", "site.logs", "outreach.get", "site.back", "site.promote", "site.var", "outreach.move"]) assert.ok(n in sample, "sample has " + n);
  for (const n of ["apps.list", "site.get", "site.logs", "outreach.get"]) assert.ok(maps.get?.[n]?.cap, "maps.get has " + n);
  for (const n of ["site.back", "site.promote", "site.var", "outreach.move"]) assert.ok(maps.act?.[n]?.cap, "maps.act has " + n);
  for (const m of [...Object.values(maps.get ?? {}), ...Object.values(maps.act ?? {})]) assert.match(m.cap, /^[a-z_]+(\.[a-z_]+)+$/);
});
