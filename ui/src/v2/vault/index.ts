// The Vault: one page of keys and sign-ins. It shows names, hosts, rules, limits and last use, and never a value.
// What a person pastes (through the one composer, say) is held in this closure only until the action that stores it returns, and is never written into the page.
import { shape } from "../shape.ts";
import { whoName } from "../../../../lib/who.ts";
import { mayShareKey, whoUnsaid, NOT_SHARED, type KeyWho } from "../key-who.ts";
import type { Card, Done, Group, Holder, Page, SiteRule, VItem, Ask } from "./queries.ts";
import { secretsOf } from "./secret.ts";
import { asksOf } from "./asks.ts";
import { editorOf } from "./edit.ts";
import { exporterOf } from "./export.ts";
import { chooseEnvFile } from "./importfile.ts";
import { readHistory } from "./history.ts";
import { classify, parseEnv, render, PHONE_BOX, siteNote, type View } from "./render.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";

export type { Surface, SurfaceCtx };
const FORID: Record<string, string> = { website: "website", outreach: "calls", calls: "calls", ads: "ads", invoice: "invoice" };
const RW: SiteRule["right"][] = ["none", "read", "act"];
/** Made-up shapes for the demo tokens, put together here so no file holds a whole key-like string */
const FAKE = {
  key: () => "sk-" + "ant-api03-" + "x".repeat(20) + "7Qm2",
  url: () => "https://app.instantly.ai/campaigns",
  login: () => "premiuminboxes.com  jordan@northwind.example  " + "x".repeat(12),
  env: () => ["INSTANTLY_API_KEY=inst_" + "live_" + "a".repeat(16), "FINDYMAIL_API_KEY=fm_" + "live_" + "b".repeat(16), "ANTHROPIC_API_KEY=sk-" + "ant-api03-" + "c".repeat(16), "OPENROUTER_API_KEY=sk-" + "or-v1-" + "d".repeat(18), "DATABASE_URL=postgres://app:" + "pw@db.northwind.example/main"].join("\n"),
  gemini: () => "AIza" + "SyA-example-gemini-key-" + "e".repeat(10),
};

/** The presses that create or write something. */
const SAVES = new Set(["addenv", "addkey", "savelogin", "changesave", "rename", "fieldadd", "fieldyes", "askgive", "exportgo", "exportget"]);

export function mount(el: HTMLElement, first: SurfaceCtx): Surface {
  let ctx = first;
  let raw = "";
  let boxed = ""; // what is in the phone's own box, before it is added
  let alive = true;
  let sig = "";
  let scrollTo: string | null = null;
  let unwatch: () => void = () => {};
  const v: View = { page: { groups: [], items: [], card: null, holders: [] } as Page, cls: null, open: {}, menu: null, mode: "use", filter: null, forId: null, added: null, may: NOT_SHARED, who: null, saved: false, envDone: false, gen: false, picked: {}, ask: null, edit: {}, can: { pick: false, copy: false }, renewed: false, siteNote: {}, provHint: false, hostOk: false, msg: null, unsaved: false, secrets: {}, asks: { list: [], msg: {}, done: "" }, past: {}, now: 0, gone: null, leftovers: [], wiping: false };
  let ready = false;

  const hidden = secretsOf({ ctx: () => ctx, secrets: v.secrets, redraw: () => draw() });
  const nameOf = (id: string) => whoName(id, v.page.holders.find((h) => h.id === id)?.name);
  const wanted = asksOf({ ctx: () => ctx, asks: v.asks, nameOf, reload: () => load() });
  const itemOf = (id: string) => v.page.items.find((x) => x.id === id);
  const editor = editorOf({ ctx: () => ctx, edits: v.edit, secrets: v.secrets, item: itemOf, reload: async (id) => { await load(); hidden.close(id); delete v.past[id]; } });
  const exporter = exporterOf({ ctx: () => ctx, view: v, secrets: v.secrets, item: itemOf });
  const draw = () => {
    if (!alive) return;
    el.classList.add("v2-vault");
    el.classList.toggle("dark", ctx.theme === "dark");
    const sc = el.scrollTop;
    v.now = ctx.now();
    v.can = { pick: !!ctx.pickFile, copy: !!ctx.copy };
    el.innerHTML = ready ? render(v) + PHONE_BOX : shape("rows", 5); // standard-ok: render() puts every value through esc(), PHONE_BOX is fixed markup
    el.scrollTop = sc;
    const boxes = (el as unknown as { querySelectorAll?: (s: string) => Iterable<{ value: string; dataset: Record<string, string> }> }).querySelectorAll?.("input[data-af]") ?? [];
    for (const b of boxes) b.value = wanted.draft(b.dataset["ask"]!, b.dataset["af"]!); // typed words are never put into the markup
    const box = (el as { querySelector?: (s: string) => { value: string; dataset: Record<string, string>; focus(): void } | null }).querySelector?.("input[data-f]");
    if (box) { box.value = hidden.draft(box.dataset["id"]!, box.dataset["f"]!); box.focus(); } // typed words are never put into the markup
    const typing = (el as unknown as { querySelectorAll?: (s: string) => Iterable<{ value: string; dataset: Record<string, string> }> }).querySelectorAll?.("input[data-e]") ?? [];
    for (const b of typing) b.value = editor.draft(b.dataset["id"]!, b.dataset["e"]!); // typed words are never put into the markup
    const pb = (el as { querySelector?: (s: string) => { value: string } | null }).querySelector?.("input[data-pb]");
    if (pb) pb.value = boxed; // typed words are never put into the markup
    if (scrollTo) {
      const row = (el as { querySelector?: (s: string) => { offsetTop: number } | null }).querySelector?.(`[data-row="${scrollTo}"]`);
      if (row) el.scrollTop = Math.max(0, row.offsetTop - 24);
      scrollTo = null;
    }
  };
  const TITLES: Record<string, Group> = {
    shared: { id: "shared", title: "Shared", one: "is shared", many: "are shared" },
    ai: { id: "ai", title: "AI accounts", one: "is an AI account", many: "are AI accounts" },
    mine: { id: "mine", title: "Only yours", one: "is only yours", many: "are only yours" },
  };
  let folderId = "";
  /** The page is put together from small reads, so each can be answered (or left unanswered) by the product on its own. */
  const load = async () => {
    const g = (q: string, i: unknown = {}) => ctx.data.get(q, i);
    const [it0, pr0, due0, pe0, ag0, ot0, gr0, card0, fo0] = await Promise.all([g("vault.items"), g("vault.providers"), g("vault.health"), g("vault.people", { kind: "person" }), g("vault.people", { kind: "agent" }), g("vault.others"), g("vault.groups"), g("vault.card"), g("vault.folder")]);
    // a server that cannot say who is asking shows no requests, and the rest of the page still loads
    v.asks.list = ((await g("vault.asks").catch(() => null)) as Ask[] | null) ?? [];
    v.leftovers = ((await g("vault.leftovers").catch(() => null)) as View["leftovers"] | null) ?? [];
    v.may = await mayShareKey(ctx.data, "vault.may-share");
    const provs = (pr0 as VItem[] | null) ?? [], pids = new Set(provs.map((x) => x.id));
    const items = [...((it0 as VItem[] | null) ?? []).filter((x) => !pids.has(x.id)), ...provs];
    const due = new Set((due0 as string[] | null) ?? []);
    const holders = [...((pe0 as Holder[] | null) ?? []), ...((ag0 as Holder[] | null) ?? []), ...((ot0 as Holder[] | null) ?? [])];
    const byId = new Map(holders.map((h) => [h.id, h]));
    for (const it of items) {
      if (due.has(it.id) && !it.warn) { it.warn = true; it.status = "Due for a change"; }
      it.who = it.who.map((w) => byId.get(w.id) ?? w);
    }
    // who may use an item, when its row does not say: one small read each
    await Promise.all(items.filter((x) => !x.account && !x.who.length).map(async (it) => {
      const refs = await ctx.data.get("vault.shares", { id: it.id }).then((x) => x as { kind: string; id: string }[] | null, () => null);
      if (refs) it.who = refs.map((r) => byId.get(r.id)).filter((h): h is Holder => !!h);
    }));
    const order = ["shared", "ai", "mine"], seen = [...new Set(items.map((x) => x.group))].sort((a, b) => (order.indexOf(a) + 1 || 9) - (order.indexOf(b) + 1 || 9));
    const groups = (gr0 as Group[] | null) ?? seen.map((id) => TITLES[id] ?? { id, title: id, one: "is here", many: "are here" });
    v.page = { groups, items, card: (card0 as Card | null) ?? null, holders };
    folderId = (fo0 as string | null) ?? "";
    ready = true;
  };
  const act = async (a: string, input: unknown): Promise<Done> => { const r = (await ctx.data.act(a, input)) as Done; await load(); if (!r.ok && r.msg) v.msg = r.msg; return r; };
  /** The person's own folder, made the first time something is saved. */
  const mine = async () => { if (!folderId) { const r = (await ctx.data.act("vault.folder.make", {})) as Done; if (r.ok) folderId = r.id ?? ""; } return folderId; }; // no re-read here: the save that follows reads the page once
  /** Saved names hold no part of what was pasted, so the second of a kind is numbered. */
  const free = (base: string) => { const taken = new Set(v.page.items.map((i) => i.name)); let s = base; for (let n = 2; taken.has(s); n++) s = `${base} ${n}`; return s; };
  let demo = false;
  const setText = (t: string, fromToken = false) => { demo = fromToken; v.who = null; v.hostOk = false; raw = t; v.cls = classify(t); v.added = null; v.saved = false; v.envDone = false; v.msg = null; v.unsaved = false; };
  const wipe = () => { raw = ""; demo = false; };
  const fromBox = () => { if (!boxed.trim()) return; setText(boxed.trim()); boxed = ""; el.scrollTop = 0; };
  const sample = () => { v.msg = "This is a sample. Paste your own to save it."; };
  const discard = () => { void ctx.data.act("vault.discard", {}).then(() => true, () => false); };

  const init = () => {
    const start = ctx.start || [], s = start.join(",");
    if (s === sig) return;
    sig = s;
    const has = (k: string) => start.includes(k), val = (k: string) => start.find((x) => x.startsWith(k + "="))?.slice(k.length + 1);
    raw = ""; v.cls = null; v.mode = "use"; v.filter = null; v.forId = null; exporter.close(); v.gen = false; v.picked = {}; v.msg = null;
    v.provHint = has("providers");
    const paste = val("paste");
    if (paste === "key") setText(FAKE.key(), true); else if (paste === "url") setText(FAKE.url(), true); else if (paste === "login") setText(FAKE.login(), true); else if (has("paste")) setText(FAKE.env(), true);
    if (has("generate")) { setText("premiuminboxes.com  jordan@northwind.example", true); v.gen = true; }
    if (has("providers") && !has("paste") && !paste) setText(FAKE.gemini(), true);
    if (has("export")) void exporter.start().then(draw);
    const fr = val("for"); if (fr && FORID[fr]) v.forId = FORID[fr]!;
    if (has("bykind")) v.mode = "kind";
    if (has("card")) v.open["visa"] = true;
    if (has("findkey")) { setText("the key the contact form uses", true); v.open["mail"] = true; }
    if (has("shared")) v.open["analytics"] = true;
    let it = val("item");
    if (has("sites")) { v.open["lpi"] = true; const it0 = v.page.items.find((x) => x.id === "lpi"), r = it0?.sites?.find((x) => x.agent.id === "sage"); if (it0 && r) v.siteNote["lpisage"] = siteNote(it0, r.agent, { ...r, right: "none" }, { ...r, right: "read" }); it = "lpi"; }
    if (has("dnc")) { v.open["instantly"] = true; it = "instantly"; }
    if (it === "premium") it = "lpi";
    if (has("shared")) it = "analytics";
    if (has("findkey")) it = undefined;
    if (it) v.open[it] = true;
    scrollTo = it && !v.forId ? it : null;
  };

  /** Every open item gets its own answer of what may be done with it; a closed one forgets what it showed */
  const openRows = () => Promise.all(v.page.items.filter((x) => v.open[x.id] && !x.account && !v.secrets[x.id]).map((x) => hidden.open(x.id)));

  /** One save at a time: a second press while the server is answering does nothing. */
  let saving = false;
  async function press(a: string, id: string | undefined, d: Record<string, string | undefined>): Promise<void> {
    if (!SAVES.has(a)) return pressed(a, id, d);
    if (saving) return;
    saving = true;
    try { await pressed(a, id, d); } finally { saving = false; }
  }

  async function pressed(a: string, id: string | undefined, d: Record<string, string | undefined>): Promise<void> {
    const item = id ? v.page.items.find((x) => x.id === id) : undefined;
    if (id && ((await wanted.press(a, id)) || (await hidden.press(a, id, d["k"] ?? "")) || (await editor.press(a, id, d["k"] ?? "")))) return;
    if (await exporter.press(a, id, d["k"] ?? "")) return;
    switch (a) {
      case "phonebox": fromBox(); return;
      case "leftask": v.wiping = true; return;
      case "leftno": v.wiping = false; return;
      case "leftyes": {
        if (!v.wiping) return;
        v.wiping = false; await act("vault.leftovers.wipe", { ids: v.leftovers.map((k) => k.itemId) }); return;
      }
      case "history": if (item && v.secrets[item.id]?.may.change) v.past[item.id] = await readHistory(ctx, item.id); return;
      case "delyes": {
        if (!item || !v.secrets[item.id]?.may.delete) return;
        hidden.close(item.id); editor.close(item.id); v.open[item.id] = false;
        const r = await act("vault.delete", { id: item.id });
        if (r.ok) { v.gone = { id: item.id, name: item.name }; ctx.onAction({ type: "delete", id }); }
        return;
      }
      case "undo": { const r = await act("vault.restore", { id }); if (r.ok) v.gone = null; return; }
      case "toggle": v.open[id!] = !v.open[id!]; if (!v.open[id!]) { v.menu = null; hidden.close(id!); editor.close(id!); delete v.past[id!]; } return;
      case "ai": case "aiopen": ctx.onOpen({ kind: "settings", id: "ai" }); return;
      case "learned": ctx.onOpen({ kind: "learn", id: id! }); return;
      case "learn": ctx.onOpen({ kind: "learn", id: "new", view: d["w"]! }); return;
      case "reload": await begin(); return;
      case "clear": wipe(); discard(); v.cls = null; v.added = null; v.saved = false; v.msg = null; v.unsaved = false; v.gen = false; return;
      case "renew": { const r = await act("vault.renew", { id: id || v.page.items.find((x) => x.warn)?.id }); if (r.ok) { v.renewed = true; ctx.onAction({ type: "renew", id }); } return; }
      case "addmenu": v.menu = v.menu === id ? null : id!; return;
      case "add": case "rm": {
        if (!item) return;
        await act(a === "add" ? "vault.grant" : "vault.revoke", { id: item.id, holder: d["w"], kind: v.page.holders.find((h) => h.id === d["w"])?.kind ?? "" });
        if (a === "add") v.menu = null;
        ctx.onAction({ type: a === "add" ? "grant" : "revoke", id, who: d["w"] }); return;
      }
      case "lim": { const l = v.page.card?.limits[Number(d["i"])]; if (!l) return; const to = Math.max(l.used, l.limit + Number(d["d"])); await act("vault.limit", { agent: l.agent.id, limit: to }); ctx.onAction({ type: "limit", agent: l.agent.id, limit: to }); return; }
      case "filter": v.filter = v.filter === id ? null : id!; return;
      case "mode": v.mode = v.mode === "kind" ? "use" : "kind"; v.filter = null; return;
      case "seeall": v.filter = null; v.forId = null; el.scrollTop = 0; return;
      case "expiring": { const w = v.page.items.find((x) => x.warn); v.filter = null; if (w) { v.open[w.id] = true; scrollTo = w.id; } return; }
      case "useopen": { const u = [...v.page.items.flatMap((x) => x.uses), ...Object.values(v.secrets).flatMap((x) => x.uses ?? [])].find((x) => x.id === d["u"]); if (u?.open) ctx.onOpen(u.open); return; }
      case "check": if (item?.check) ctx.onOpen(item.check.open); return;
      case "gen": v.gen = true; return;
      case "sample": {
        const w = d["w"]!;
        setText(w === "local" ? "localhost:11434" : ({ Anthropic: "sk-" + "ant-api03-" + "x".repeat(16) + "7Qm2", OpenAI: "sk-" + "proj-" + "x".repeat(16) + "1a2b", Gemini: FAKE.gemini(), xAI: "xai-" + "x".repeat(16) + "c41e", OpenRouter: "sk-" + "or-v1-" + "x".repeat(16) + "5a7d" } as Record<string, string>)[w] || "", true);
        return;
      }
      case "siteright": case "siteplace": {
        const r = item?.sites?.find((x) => x.agent.id === d["k"]); if (!item || !r) return;
        const next: SiteRule = a === "siteright" ? { ...r, right: RW[(RW.indexOf(r.right) + 1) % 3]! } : { ...r, place: r.place === "own" ? "chrome" : "own" };
        v.siteNote[item.id + r.agent.id] = siteNote(item, r.agent, r, next);
        await act("vault.site", { id: item.id, agent: r.agent.id, right: next.right, place: next.place });
        ctx.onAction({ type: "site", id, agent: r.agent.id, right: next.right, where: next.place }); return;
      }
      case "envfile": {
        const f = await chooseEnvFile(ctx); if (!f) return;
        wipe(); el.scrollTop = 0;
        if ("msg" in f) { v.cls = null; v.msg = f.msg; return; }
        setText(f.text); v.cls = { t: "env", items: parseEnv(f.text) }; return;
      }
      case "addenv": {
        if (demo) { sample(); return; }
        const n = v.cls && v.cls.t === "env" ? v.cls.items.length : 0;
        const val = raw; v.msg = null; v.unsaved = true; // the value stays until the server has it
        const r = await act("vault.add.env", { value: val, folderId: await mine(), name: free("Imported .env") });
        if (!r.ok) return;
        if (raw === val) { wipe(); v.envDone = true; }
        ctx.onAction({ type: "imported", count: r.added ?? n }); return;
      }
      case "allowhost": v.hostOk = !v.hostOk; return;
      case "pick": v.picked[d["k"]!] = !v.picked[d["k"]!]; return;
      case "keywho": v.who = d["v"] as KeyWho; return;
      case "addkey": {
        if (demo) { sample(); return; }
        const w = d["w"]!, local = w === "local";
        if (!local && whoUnsaid(v.may, v.who)) return;
        const to = !local && v.may.ask && v.who === "everyone" ? "vault.add.ai-everyone" : "vault.add.ai";
        const val = raw; v.msg = null; v.unsaved = true;
        const r = await act(to, { provider: w, ...(local ? { address: d["addr"] } : { value: val }) });
        if (!r.ok) return;
        if (raw === val) { wipe(); v.who = null; v.added = w; }
        ctx.onAction({ type: "added", id: r.id }); return;
      }
      case "savelogin": {
        if (demo) { sample(); return; }
        const agents = Object.keys(v.picked).filter((k) => v.picked[k]), site = d["h"]!;
        const val = raw; v.msg = null; v.unsaved = true;
        const r = await act("vault.add.login", { site, agents, folderId: await mine(), name: free("Pasted login"), value: val, generated: v.gen, ...(v.hostOk && v.cls?.t === "login" && v.cls.suggest ? { host: v.cls.suggest } : {}) });
        if (!r.ok) return;
        const same = raw === val;
        if (same) wipe();
        for (const holder of agents) await act("vault.grant", { id: r.id, kind: "agent", holder });
        if (same) v.saved = true;
        ctx.onAction({ type: "login", site, who: agents }); return;
      }
    }
  }
  const typed = (e: { target: unknown }) => { const t = e.target as { value?: string; dataset?: Record<string, string> } | null; if (t?.dataset?.["pb"]) boxed = t.value ?? ""; else if (t?.dataset?.["e"]) editor.type(t.dataset["id"]!, t.dataset["e"], t.value ?? ""); else if (t?.dataset?.["f"]) hidden.type(t.dataset["id"]!, t.dataset["f"]!, t.value ?? ""); else if (t?.dataset?.["af"]) wanted.type(t.dataset["ask"]!, t.dataset["af"], t.value ?? ""); };
  const run = (p: Promise<unknown>) => { p.then(draw, (e: unknown) => { v.msg = (e as { sentence?: string } | null)?.sentence ?? "That did not work. Try again."; draw(); }); };
  const click = (e: { target: unknown }) => {
    const t = e.target as { closest?: (s: string) => unknown } | null;
    const b = (t?.closest ? t.closest("[data-a]") : null) as { dataset: Record<string, string | undefined> } | null;
    if (!b) return;
    run(press(b.dataset["a"]!, b.dataset["id"], b.dataset).then(openRows)); // a press or a count may have opened a row
  };
  const key = (e: { key?: string; target: unknown; preventDefault?: () => void }) => {
    if (e.key === "Escape" && (raw || v.cls)) { wipe(); discard(); v.cls = null; draw(); return; }
    const t = e.target as { closest?: (s: string) => unknown; click?: () => void; dataset?: Record<string, string> } | null;
    if (e.key === "Enter" && t?.dataset?.["pb"]) { e.preventDefault?.(); fromBox(); draw(); return; }
    const b = t?.closest ? t.closest("[role=button]") : null;
    if (b && b === t && (e.key === "Enter" || e.key === " ")) { e.preventDefault?.(); t.click?.(); }
  };
  el.addEventListener("click", click);
  el.addEventListener("keydown", key as EventListener);
  el.addEventListener("input", typed as EventListener);

  const begin = (): Promise<void> => load().then(async () => { v.failed = false; init(); await openRows(); draw(); unwatch = ctx.data.watch("vault.items", {}, () => { load().then(draw, () => undefined); }); }, () => { ready = true; v.failed = true; draw(); });
  void begin();

  return {
    update(next) { ctx = { ...ctx, ...next }; init(); draw(); if (ready) run(openRows()); },
    say(text) {
      const t = String(text || "").trim();
      if (!t || !ready) return false;
      setText(t); draw(); return true;
    },
    hint: () => "Paste a key or say what you need",
    unmount() { alive = false; raw = ""; boxed = ""; hidden.clear(); wanted.clear(); editor.clear(); exporter.close(); discard(); el.removeEventListener("input", typed as EventListener); unwatch(); el.removeEventListener("click", click); el.removeEventListener("keydown", key as EventListener); el.innerHTML = ""; },
  };
}
