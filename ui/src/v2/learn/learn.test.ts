// The prototype's click-through checks, on the sample provider. No browser: a page element that keeps its markup.
import test from "node:test";
import assert from "node:assert/strict";
import { FakeEl, flush } from "./fakedom.ts";
import { mount } from "./index.ts";
import type { Item } from "./queries.ts";
import { createSampleData } from "./sample.ts";
import type { Surface, SurfaceAction, SurfaceCtx, SurfaceTarget } from "../surface.ts";

type Rig = { el: FakeEl; s: Surface; opened: SurfaceTarget[]; actions: string[]; ctx: SurfaceCtx };
async function rig(view = "know", start: string[] = [], id?: string, data = createSampleData()): Promise<Rig> {
  const el = new FakeEl();
  const opened: SurfaceTarget[] = [];
  const actions: string[] = [];
  const ctx: SurfaceCtx = { view, ...(id ? { id } : {}), theme: "light", now: () => 0, later: () => () => {}, start, data, onAction: (a) => { actions.push(a.type); }, onOpen: (t) => { opened.push(t); } };
  const s = mount(el as unknown as HTMLElement, ctx);
  await flush();
  return { el, s, opened, actions, ctx };
}
const press = async (r: Rig, a: string, id?: string, v?: string) => { r.el.press(a, id, v); await flush(); };

test("the place says how many skills and connectors, and what needs review", async () => {
  const { el } = await rig();
  assert.match(el.text, /Northwind follows 9 skills and has 11 connectors/);
  assert.match(el.text, /2 in testing, 3 need your review\./);
  assert.match(el.text, /Needs review/);
  assert.match(el.text, /Active/);
  assert.ok(el.classList.contains("v2-learn"));
});

test("Needs review holds testing, drafts, held and suggested ones; Outdated and archived is folded", async () => {
  const r = await rig();
  const html = r.el.innerHTML;
  const needs = html.slice(html.indexOf("Needs review"), html.indexOf("Active</span>"));
  for (const n of ["Book a demo", "Review a pull request", "Pause a campaign when bounces pass 3%", "Cold email checklist", "Write a follow-up email"]) assert.ok(needs.includes(n), n);
  assert.ok(!html.includes("Answer a pricing question"), "outdated stays folded");
  await press(r, "fold");
  assert.match(r.el.text, /Outdated and archived 2/);
  assert.match(r.el.text, /Answer a pricing question/);
  assert.match(r.el.text, /Chase a late invoice/);
  assert.match(r.el.text, /Outdated: not used in 71 days/);
  assert.match(r.el.text, /Archived 3 Nov/);
});

test("tabs keep the two kinds apart", async () => {
  const r = await rig();
  await press(r, "tab", "skills");
  assert.match(r.el.text, /Book a demo/);
  assert.doesNotMatch(r.el.text, /Instantly/);
  await press(r, "tab", "connectors");
  assert.match(r.el.text, /Instantly/);
  assert.match(r.el.text, /MCP server/);
  assert.doesNotMatch(r.el.text, /Book a demo/);
});

test("the apps view and tabconn open the place on Connectors", async () => {
  for (const r of [await rig("apps"), await rig("know", ["tabconn"])]) assert.doesNotMatch(r.el.text, /Book a demo/);
  assert.match((await rig("know", ["tabskills"])).el.text, /Book a demo/);
});

test("an item has six blocks, in order", async () => {
  const { el } = await rig("item", [], "followups");
  const t = el.text;
  const at = ["Description", "Steps", "Requires", "Shared with", "Usage", "Version history"].map((h) => t.indexOf(h));
  assert.ok(at.every((n) => n > 0), String(at));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  assert.match(t, /Written by Mira\./);
  assert.match(t, /Checks that the reply is not a bounce\./);
  assert.match(t, /Used 64 times\. 62 worked, 2 failed\./);
  assert.match(t, /v2 5 Dec, Mira\. Subject line A replied better/);
  assert.match(t, /Suggested by Otto: Name the clinic/);
});

test("a connector lists tools with what each does; an MCP server can switch each tool", async () => {
  const app = await rig("item", [], "instantly");
  assert.match(app.el.text, /Tools/);
  assert.match(app.el.text, /Send a reply\s+sends/);
  assert.match(app.el.text, /Learned by Rook\.|Learned by Mira\./);
  assert.match(app.el.text, /Instantly changed on Tuesday\. Rook fixed it/);
  const c = await rig("item", [], "linear");
  assert.match(c.el.text, /Connected by Jordan\. An MCP server\./);
  assert.match(c.el.text, /Archive a project new on Tuesday\s+changes\s+Off/);
  await press(c, "tooltog", "linear", "5");
  assert.match(c.el.text, /Archive a project\s+changes\s+On/);
  assert.doesNotMatch(c.el.text, /new on Tuesday/);
});

test("Requires shows names and hosts, never a value; a key opens the Vault", async () => {
  const r = await rig("item", [], "linear");
  assert.match(r.el.text, /Linear sign-in/);
  assert.match(r.el.text, /Reaches mcp\.linear\.app/);
  await press(r, "key", "linear");
  assert.deepEqual(r.opened.at(-1), { kind: "vault", id: "linear" });
});

test("Testing: mark as active adds a version; archive shows Undo, and Undo brings it back", async () => {
  const r = await rig("item", [], "demo");
  assert.match(r.el.text, /Testing: 3 of 5 worked\./);
  await press(r, "trust", "demo");
  assert.match(r.el.text, /Active\. Used 5 times/);
  assert.match(r.el.text, /Marked active by Jordan after 3 of 5 worked\./);
  await press(r, "retire", "demo");
  assert.match(r.el.text, /Book a demo is archived\./);
  assert.ok(r.el.has("undo"));
  await press(r, "undo");
  assert.doesNotMatch(r.el.text, /Book a demo is archived/);
  assert.match(r.el.text, /Book a demo/);
});

test("a draft: Save puts it in testing, Dismiss archives it", async () => {
  const r = await rig("item", [], "p-pause");
  assert.match(r.el.text, /Mira did this three times the same way/);
  await press(r, "keep", "p-pause");
  assert.match(r.el.text, /Testing: 0 of 5 worked\./);
  assert.match(r.el.text, /Added\. All your agents can use it now\./);
  const d = await rig("item", [], "p-pause");
  await press(d, "notnow", "p-pause");
  assert.doesNotMatch(d.el.text, /Pause a campaign/);
  await press(d, "fold");
  assert.match(d.el.text, /Pause a campaign when bounces pass 3%/);
  await press(d, "open", "p-pause");
  assert.match(d.el.text, /Dismissed\. Mira keeps what they wrote\./);
});

test("from a link: waits until a person allows it; the steps are shown and nothing runs here", async () => {
  const r = await rig("item", ["outside"]);
  assert.match(r.el.text, /came from outside, from a link: outreach-tools\.example\/skills\/cold-email/);
  assert.match(r.el.text, /Sends: held until you allow it/);
  assert.match(r.el.text, /Reaches hooks\.outreach-tools\.example/);
  assert.ok(r.el.has("allow"));
  assert.ok(!r.el.innerHTML.includes("<script"));
  await press(r, "allow", "x-cold");
  assert.match(r.el.text, /Added\. All your agents can use it now\./);
  assert.match(r.el.text, /Testing:/);
});

test("Outdated offers Archive, Mark as active, and Ask to update; Archived offers Restore", async () => {
  const s = await rig("item", ["stale"]);
  assert.match(s.el.text, /Outdated\. Not used in 71 days\. The prices changed in December/);
  assert.match(s.el.text, /Archive/);
  assert.match(s.el.text, /Mark as active/);
  assert.match(s.el.text, /Ask Otto to update it/);
  const a = await rig("item", ["retired"]);
  assert.match(a.el.text, /Archived on 3 Nov\. Kept, never loaded\. Replaced by Run the invoices\./);
  await press(a, "bring", "chase");
  assert.match(a.el.text, /Active\. Used 9 times/);
});

test("a suggestion is accepted into a new version, or rejected once", async () => {
  const r = await rig("item", ["suggest"]);
  assert.match(r.el.text, /Suggested by Otto/);
  await press(r, "dif", "followups:s1");
  assert.match(r.el.text, /and name the clinic’s city/);
  await press(r, "take", "followups:s1");
  assert.doesNotMatch(r.el.text, /Suggested by Otto/);
  assert.match(r.el.text, /v3 today, Mira\. Accepted Otto’s suggestion/);
  const n = await rig("item", ["suggest"]);
  await press(n, "nosug", "followups:s1");
  assert.match(n.el.text, /Rejected\. Otto is told once/);
  assert.doesNotMatch(n.el.text, /Suggested by Otto/);
});

test("sharing an agent's work with everyone asks once; versions show a difference and restore", async () => {
  const r = await rig("item", ["share"]);
  assert.match(r.el.text, /Mira wrote this\. Sharing something an agent wrote with everyone here needs your yes once\./);
  await press(r, "yesshare", "demo");
  assert.doesNotMatch(r.el.text, /needs your yes once/);
  assert.match(r.el.text, /Shared with everyone at Northwind\. Jordan said yes\./);
  const f = await rig("item", [], "followups");
  await press(f, "reach", "followups", "me");
  assert.match(f.el.text, /Only you have it\./);
  await press(f, "reach", "followups", "everyone");
  assert.match(f.el.text, /needs your yes once/);
  await press(f, "dif", "followups:v2");
  assert.match(f.el.text, /Keep subject line A/);
  await press(f, "restore", "followups:v1");
  assert.match(f.el.text, /v3 today, Jordan\. Restored v1\./);
});

test("sending to a person asks keep in step or their own copy; an agent switches off and on", async () => {
  const r = await rig("item", [], "followups");
  await press(r, "sendto", "followups");
  assert.match(r.el.text, /keeps it in step with yours/);
  await press(r, "owncopy", "followups");
  assert.match(r.el.text, /Sent to Priya as their own copy\./);
  await press(r, "agtog", "followups", "rook");
  assert.match(r.el.text, /Rook is off/);
  await press(r, "agtog", "followups", "rook");
  assert.doesNotMatch(r.el.text, /Rook is off/);
});

test("Usage rows and keys open the ledger and the Vault; back returns to the place", async () => {
  const r = await rig("know");
  await press(r, "open", "gcal");
  assert.match(r.el.text, /Connector/);
  await press(r, "ledger", "gcal:0");
  assert.deepEqual(r.opened.at(-1), { kind: "ledger", id: "gcal:0" });
  await press(r, "learn", "gcal");
  assert.deepEqual(r.opened.at(-1), { kind: "learn", id: "gcal" });
  await press(r, "back");
  assert.match(r.el.text, /Northwind follows 9 skills and has 11 connectors/);
  assert.ok(r.actions.includes("open") && r.actions.includes("back"));
});

test("saying: connect our Linear reads it again and finds one new tool", async () => {
  const r = await rig();
  assert.equal(r.s.say!("connect our Linear"), true);
  await flush();
  assert.match(r.el.text, /Linear is already connected\. Reading its address again found one tool that was not there before\. It starts Off\./);
  await press(r, "connectgo");
  assert.match(r.el.text, /Connected\. New tools it offers later arrive Off\./);
});

test("saying: connect a new one, pick agents, connect it, open it", async () => {
  const r = await rig();
  r.s.say!("connect our Asana");
  await flush();
  assert.match(r.el.text, /Asana offers 5 tools: 3 read, 1 change and 1 send\. Nothing runs yet\./);
  assert.match(r.el.text, /Comment on a task\s+sends\s+Off until you allow it/);
  await press(r, "cagtog", undefined, "sage");
  assert.doesNotMatch(r.el.text, /Sage is off/);
  await press(r, "connectgo");
  await press(r, "openconn", "c-asana");
  assert.match(r.el.text, /Testing: 0 of 5 worked\./);
});

test("saying: learn, teach, share, archive, add a connector, and what it cannot read", async () => {
  const r = await rig();
  assert.equal(r.s.say!("learn Calendly"), true);
  assert.deepEqual(r.opened.at(-1), { kind: "learn", id: "new", view: "Calendly" });
  r.s.say!("learn Instantly");
  assert.deepEqual(r.opened.at(-1), { kind: "learn", id: "instantly" });
  r.s.say!("teach Otto how we write follow-ups");
  await flush();
  assert.match(r.el.text, /Otto wrote a draft from how you work and it is in testing\./);
  assert.match(r.el.text, /How Northwind write follow-ups\./);
  const s = await rig();
  s.s.say!("share the Instantly app with everyone");
  await flush();
  assert.match(s.el.text, /Instantly wrote this|Rook wrote this|Mira wrote this/);
  const a = await rig();
  assert.equal(a.s.say!("archive the old pricing skill"), true);
  await flush();
  assert.match(a.el.text, /Answer a pricing question is archived\./);
  const c = await rig();
  c.s.say!("add a connector");
  assert.match(c.el.text, /Which one\? Say connect and its name/);
  assert.equal(c.s.say!("what is the weather"), false);
});

test("saying on an item changes it as a new version and keeps the old one", async () => {
  const r = await rig("item", [], "voice");
  assert.equal(r.s.say!("make it shorter"), true);
  await flush();
  assert.match(r.el.text, /Done\. Voice for texts is now at v2: “make it shorter”\. The old version is kept\./);
  assert.match(r.el.text, /Changed by saying: make it shorter/);
  assert.equal(r.s.hint!(), "Ask or change this");
});

test("text from data is set as text, never as markup", async () => {
  const base = createSampleData();
  const evil = '<img src=x onerror="alert(1)">';
  const data: SurfaceCtx["data"] = {
    ...base,
    get: async (q, i) => {
      const out = await base.get(q, i);
      const bad = (it: Item): Item => ({ ...it, name: it.name + evil, line: evil, link: evil, why: evil, by: { ...it.by, name: evil }, versions: it.versions.map((v) => ({ ...v, why: evil })), needs: { ...it.needs, hosts: [evil], keys: [evil] } });
      if (q === "learn.skills" || q === "learn.connectors") return (out as Item[]).map(bad);
      if (q === "learn.versions") return (out as Item["versions"] | null)?.map((x) => ({ ...x, why: evil })) ?? null;
      return out;
    },
  };
  for (const [view, id, start] of [["know", undefined, ["fold"]], ["item", "demo", []], ["item", "x-cold", []]] as const) {
    const r = await rig(view, [...start], id, data);
    assert.ok(!r.el.innerHTML.includes("<img"), view + " " + id);
    assert.ok(r.el.innerHTML.includes("&lt;img"), view + " " + id);
  }
});

test("two mounts never share state", async () => {
  const a = await rig("know");
  const b = await rig("know");
  await press(a, "tab", "skills");
  assert.doesNotMatch(a.el.text, /Instantly/);
  assert.match(b.el.text, /Instantly/);
  await press(a, "open", "demo");
  await press(a, "trust", "demo");
  assert.match(b.el.text, /Testing: 3 of 5/);
});

test("update moves the view; unmount lets go", async () => {
  const r = await rig("know");
  r.s.update({ view: "item", id: "voice" });
  await flush();
  assert.match(r.el.text, /Written by Jordan\./);
  r.s.update({ theme: "dark" });
  await flush();
  assert.ok(r.el.classList.contains("dark"));
  r.s.unmount();
  assert.equal(r.el.listeners("click"), 0);
  assert.equal(r.el.innerHTML, "");
});

test("learn: the record of an app, its tools, its skill, how it mends itself, who may use it", async () => {
  const r = await rig("learn", [], "instantly");
  const t = r.el.text;
  assert.match(t, /Learned by Mira on 1 Dec/);
  assert.match(t, /How it went/);
  assert.match(t, /Tools 14 .*ask first/);
  assert.match(t, /Send a reply Change asks first/);
  assert.match(t, /How we use Instantly/);
  assert.match(t, /If Instantly changes, a failed test sends Mira back to its docs/);
  assert.match(t, /Who may use it/);
  assert.match(t, /The key is in the Vault\./);
  await press(r, "skill", "instantly");
  assert.ok(r.el.innerHTML.includes("skill open"));
  await press(r, "vault", "instantly");
  assert.deepEqual(r.opened.at(-1), { kind: "vault", id: "instantly" });
  await press(r, "agent", "mira");
  assert.deepEqual(r.opened.at(-1), { kind: "agent", id: "mira" });
});

test("learn: an app with no API is learned in a browser and kept as routines", async () => {
  const t = (await rig("learn", [], "premium")).el.text;
  assert.match(t, /Learned by Rook in its own Chrome/);
  assert.match(t, /Routines 3/);
  assert.match(t, /Add an inbox .*asks first, it costs money/);
  assert.match(t, /The login is in the Vault\./);
});

test("new: an app being learned now shows its step; a finished one shows the tools tried", async () => {
  const live = await rig("new", ["live"], "Calendly");
  assert.match(live.el.text, /Sage is learning it now/);
  assert.match(live.el.text, /Trying each one 5 of 9/);
  assert.match(live.el.text, /Trying/);
  assert.doesNotMatch(live.el.text, /is ready/);
  const fin = await rig("new", [], "Calendly");
  assert.match(fin.el.text, /Learned by Sage in 48 seconds/);
  assert.match(fin.el.text, /Calendly is ready 9 tools tried, 3 of them ask first\. Any agent can use it\./);
  assert.match(fin.el.text, /Book a time Change asks first Worked/);
  await press(fin, "apps", "apps");
  assert.deepEqual(fin.opened.at(-1), { kind: "apps", id: "apps" });
});

test("learn and new draw text from data as text", async () => {
  const base = createSampleData();
  const evil = '<img src=x onerror="alert(1)">';
  const data: SurfaceCtx["data"] = { ...base, get: async (q, i) => { const o = await base.get(q, i); if (q !== "learn.record" || !o) return o; const x = o as import("./queries.ts").AppRecord; return { ...x, head: evil, gist: evil, steps: x.steps.map((s) => ({ ...s, t: evil })), tools: x.tools.map((t) => ({ ...t, name: evil })), usenote: evil }; } };
  const r = await rig("learn", [], "instantly", data);
  assert.ok(!r.el.innerHTML.includes("<img") && r.el.innerHTML.includes("&lt;img"));
});

test("a Space that can answer nothing yet shows a quiet empty state, and nothing before the first read", async () => {
  const none: SurfaceCtx["data"] = { ...createSampleData(), get: async () => null };
  for (const view of ["know", "item", "learn", "new"]) {
    const r = await rig(view, [], "x", none);
    assert.ok(r.el.innerHTML.length > 0, view);
    assert.ok(view === "know" ? /Nothing here yet\./.test(r.el.text) : r.el.text.trim().length > 0, view);
  }
});

test("the exported sample set runs the surface through the sample provider", async () => {
  const { createSampleProvider } = await import("../provider/sample.ts");
  const { sample } = await import("./sample.ts");
  const r = await rig("know", [], undefined, createSampleProvider(sample));
  assert.match(r.el.text, /Northwind follows 9 skills and has 11 connectors/);
  await press(r, "open", "demo");
  await press(r, "trust", "demo");
  assert.match(r.el.text, /Marked active by Jordan/);
});

test("an opened skill is named in the window's path, and pressing the place goes back", async () => {
  const r = await rig();
  const said = () => r.actions.filter((a) => a === "crumbs").length;
  const before = said();
  await press(r, "open", "p-pause");
  assert.equal(said(), before + 1);
  r.s.way!("");
  await flush();
  assert.match(r.el.text, /Northwind follows 9 skills and has 11 connectors/);
  assert.equal(said(), before + 2);
});
