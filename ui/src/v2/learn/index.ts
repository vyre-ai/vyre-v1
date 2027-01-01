// Skills and Connectors: one list, two kinds. Views: know (the place), item (one skill or connector), apps (the place on Connectors).
// State lives inside mount. Every effect goes through ctx.data.act, and text from data reaches the page only through esc().
import { shape } from "../shape.ts";
import type { AppRecord, Done, Item, Place, Probe, State, Version } from "./queries.ts";
import { newPage, recordPage } from "./record.ts";
import { connect } from "./connect.ts";
import { render, type Conn, type View } from "./render.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { waySayer } from "../shell/path-say.ts";

type Click = { dataset: Record<string, string | undefined> };
export type { Surface, SurfaceCtx };

const STATE_TOKEN: Record<string, State> = { proposed: "draft", trial: "trial", outside: "held", stale: "stale", retired: "retired" };
const nameOf = (q: string) => { const n = q.trim(); return n.charAt(0).toUpperCase() + n.slice(1); };

export function mount(el: HTMLElement, first: SurfaceCtx): Surface {
  let ctx = first;
  const v: View = { items: [], place: { org: "" } as Place, tab: "all", nav: null, fold: false, conn: null, msg: null, undo: null, diff: {}, sugNo: {}, askShare: null, sendTo: null, sentTo: null, agents: [] };
  let sig = "";
  let ready = false;
  let alive = true;
  let unwatch: () => void = () => {};
  let rec: AppRecord | null = null;
  const skillOpen: Record<string, boolean> = {};
  const isRec = () => ctx.view === "learn" || ctx.view === "new";
  const recHtml = () => (rec ? (ctx.view === "new" ? newPage(rec) : recordPage(rec, !!skillOpen[rec.id])) : `<p class="gist">Nothing is known about this app yet.</p>`);

  const get = (id: string) => v.items.find((x) => x.id === id);
  let admin = false;
  const links = connect({ ctx: () => ctx }, async () => { v.nav = null; await load(); });
  /** The connector page on screen, if one is: its part is read before it is drawn */
  const openItem = () => (ready && !isRec() && v.nav && get(v.nav)?.kind === "connection" ? v.nav : null);
  const sayWay = waySayer((a) => ctx.onAction(a));
  const openName = (): string | undefined => (v.nav === "connect" ? (v.conn ? "Connector " + v.conn.name : undefined) : v.items.find((x) => x.id === v.nav)?.name);
  const draw = () => {
    if (!alive) return;
    const open = ready && !isRec() && v.nav ? openName() : undefined;
    sayWay(open ? [{ id: v.nav!, name: open }] : []);
    el.classList.add("v2-learn");
    el.classList.toggle("dark", ctx.theme === "dark");
    el.classList.toggle("nw", el.clientWidth > 0 && el.clientWidth < 760);
    const sc = el.scrollTop;
    el.innerHTML = `<div class="w">${ready ? (isRec() ? recHtml() : links.page() || render(v, { bar: links.bar(admin), item: v.nav ? links.item(v.nav) : "" })) : shape("rows", 5)}</div>`; // standard-ok: render() puts every value through esc()
    el.scrollTop = sc;
  };
  const agentsOf = (items: Item[]) => {
    const seen = new Map<string, string>();
    for (const it of items) for (const a of it.agents) if (!seen.has(a.id)) seen.set(a.id, a.name);
    return [...seen].map(([id, name]) => ({ id, name }));
  };
  /** The list answers the rows; one item's versions and use come when it is opened */
  const hydrate = async (id: string | null) => {
    if (!id || id === "connect") return;
    const it = v.items.find((x) => x.id === id);
    if (!it || it.kind !== "skill") return;
    const versions = await ctx.data.get("learn.versions", { id }).then((x) => x as Version[] | null, () => null); // a failed read leaves the row as the list gave it
    if (versions) it.versions = versions;
  };
  const load = async () => {
    const [skills0, conns0, place0, space] = await Promise.all([ctx.data.get("learn.skills", {}), ctx.data.get("learn.connectors", {}), ctx.data.get("learn.place", {}), ctx.data.get("session.space").catch(() => null)]);
    const items = [...((skills0 as Item[] | null) ?? []), ...((conns0 as Item[] | null) ?? [])], place = (place0 as Place | null) ?? { org: typeof space === "string" ? space : "" };
    v.items = items; v.place = place; v.agents = agentsOf(items); ready = true;
    if (isRec()) { const nw = ctx.view === "new"; rec = (await ctx.data.get("learn.record", { id: nw ? "new" : ctx.id ?? "", ...(nw ? { name: ctx.id ?? "" } : {}), start: ctx.start ?? [] })) as AppRecord | null; }
    admin = await ctx.data.get("learn.home", {}).then((x) => !!(x as { admin?: boolean } | null)?.admin, () => false);
    await hydrate(v.nav);
    await links.show(openItem());
  };
  const act = async (a: string, input: unknown): Promise<Done> => {
    const r = (await ctx.data.act(a, input)) as Done;
    await load();
    if (!r.ok && r.msg && r.msg !== "ask") v.msg = r.msg;
    return r;
  };
  const probe = async (name: string, addr?: string): Promise<Conn> => {
    const p = (await ctx.data.get("learn.probe", { name, addr })) as Probe;
    const ex = v.items.find((x) => x.name.toLowerCase() === p.name.toLowerCase() && x.kind !== "skill");
    const ag: Record<string, boolean> = {};
    v.agents.forEach((a, i) => { ag[a.id] = i < 2; });
    return { name: p.name, addr: p.addr, tools: p.tools, ag, done: false, existing: ex?.id, unknown: p.unknown };
  };

  /** Where the view and start tokens put the page. Runs again only when they change. */
  const init = async () => {
    const start = ctx.start || [];
    const s = ctx.view + ":" + start.join() + ":" + (ctx.id || "");
    if (s === sig) return;
    sig = s;
    v.msg = null; v.sendTo = null; v.askShare = null; v.conn = null;
    if (ctx.view === "apps") { v.tab = "connectors"; v.nav = null; }
    else if (ctx.view === "know" || ctx.view === "skills") { v.nav = null; v.tab = "all"; }
    else if (ctx.view === "item") v.nav = ctx.id || null;
    const has = (t: string) => start.includes(t);
    if (ctx.view !== "know") {
      const first = (f: (x: Item) => boolean) => v.items.find(f)?.id ?? null;
      if (has("changed")) v.nav = first((x) => !!x.changed);
      else if (has("suggest")) v.nav = first((x) => x.suggestions.length > 0);
      else if (has("share")) { v.nav = first((x) => x.by.agent && x.reach !== "everyone" && x.kind === "skill" && x.state === "trial"); v.askShare = v.nav; }
      else if (has("connect")) { v.conn = await probe("Asana"); v.nav = "connect"; }
      else for (const k of Object.keys(STATE_TOKEN)) if (has(k)) { v.nav = first((x) => x.state === STATE_TOKEN[k]); break; }
    }
    await hydrate(v.nav);
    if (has("tabskills")) v.tab = "skills";
    if (has("tabconn")) v.tab = "connectors";
    if (has("fold")) v.fold = true;
  };

  const start = async () => {
    await load();
    await init();
    draw();
  };
  /** `panel` says the refusal belongs to a connector panel; anything else is said by the page itself */
  const failed = (e: unknown, panel = false) => {
    const x = e as { sentence?: string; name?: string; message?: string } | null;
    const sentence = x?.sentence ?? (x?.name === "FolderNotShared" ? x.message! : "That did not work. Try again.");
    if (links.busy() || (panel && openItem())) links.fail(sentence); else v.msg = sentence;
    draw();
  };
  /** A change elsewhere does not draw over a panel somebody is typing in */
  const redraw = () => { if (!links.busy()) draw(); };
  const run = (p: Promise<unknown>, panel = false) => { p.then(draw, (e: unknown) => failed(e, panel)); };
  const skill = (it: Item | undefined) => !it || it.kind === "skill";
  const stateAct = (it: Item) => (skill(it) ? (it.state === "held" || it.state === "draft" ? "learn.skill.decide" : "learn.skill.state") : "learn.connector.state");
  const reachAct = (it: Item) => (skill(it) ? "learn.skill.reach" : "learn.connector.reach");

  /** One press. a is the action word, id the item (or item:version), d the button's data. */
  async function press(a: string, id: string | undefined, d: Click["dataset"]): Promise<void> {
    const item = id ? get(String(id).split(":")[0]!) : undefined;
    const sub = id && String(id).includes(":") ? String(id).split(":")[1]! : "";
    const setState = (state: State, why?: string) => act(stateAct(item!), { id: item!.id, state, why });
    if (a.startsWith("x.")) {
      await links.press(a, id, d.v);
      if (a === "x.close") await load();
      return;
    }
    switch (a) {
      case "skill": skillOpen[String(id)] = !skillOpen[String(id)]; return;
      case "agent": ctx.onOpen({ kind: "agent", id: String(id) }); return;
      case "vault": ctx.onOpen({ kind: "vault", id: String(id) }); return;
      case "apps": ctx.onOpen({ kind: "apps", id: "apps" }); return;
      case "open": v.nav = id || null; v.msg = null; await hydrate(v.nav); await links.show(openItem()); return;
      case "back": links.close(); await links.show(null); v.nav = null; v.msg = null; v.sendTo = null; v.conn = null; return;
      case "tab": v.tab = id === "apps" || id === "connections" || id === "connectors" ? "connectors" : id === "skills" ? "skills" : "all"; v.nav = null; return;
      case "fold": v.fold = !v.fold; return;
      case "undo": if (v.undo) { const u = v.undo; v.undo = null; await act(stateAct(get(u.id)!), { id: u.id, state: u.was }); } return;
      case "keep": await setState("trial"); v.msg = "Added. All your agents can use it now."; return;
      case "first": v.msg = "Say what to change in the field below."; return;
      case "notnow": await setState("retired", `Dismissed. ${item!.by.name} keeps what they wrote.`); v.nav = null; return;
      case "trust": await setState("inuse"); return;
      case "retire": { const was = item!.state; await setState("retired"); if (was !== "held" && was !== "draft") v.undo = { id: item!.id, was, text: `${item!.name} is archived.` }; v.nav = null; return; }
      case "bring": await setState("inuse"); return;
      case "allow": await setState("trial"); v.msg = "Added. All your agents can use it now."; return;
      case "reach": { const r = await act(reachAct(item!), { id: item!.id, reach: d.v }); if (!r.ok && r.msg === "ask") v.askShare = item!.id; return; }
      case "yesshare": v.askShare = null; await act(reachAct(item!), { id: item!.id, reach: "everyone", confirmed: true }); return;
      case "notyet": v.askShare = null; return;
      case "sendto": v.sendTo = item!.id; return;
      case "keepstep": case "owncopy": {
        v.sendTo = null;
        const sent = await act("learn.send", { id: item!.id, mode: a === "keepstep" ? "step" : "copy" });
        const to = item!.peer || "them";
        if (!sent.ok) return;
        v.sentTo = { id: item!.id, text: a === "keepstep" ? `Sent to ${to}. They keep it in step with yours.` : `Sent to ${to} as their own copy.` };
        return;
      }
      case "agtog": { const cur = item!.agents.find((x) => x.id === d.v); await act(skill(item) ? "learn.skill.agent" : "learn.connector.agent", { id: item!.id, agents: item!.agents.filter((a) => (a.id === d.v ? !cur?.on : a.on)).map((a) => a.id) }); return; }
      case "tooltog": { const i = Number(d.v); await act("learn.tool", { id: item!.id, index: i, on: !item!.parts[i]?.on }); return; }
      case "dif": v.diff[String(id)] = !v.diff[String(id)]; return;
      case "restore": await act(skill(item) ? "learn.skill.restore" : "learn.connector.restore", { id: item!.id, version: sub, previous: item!.versions[1]?.id === sub }); return;
      case "take": await act("learn.suggestion", { id: item!.id, suggestion: sub, take: true }); return;
      case "nosug": {
        const by = item!.suggestions.find((s) => s.id === sub)?.by.name || "They";
        v.sugNo[item!.id + sub] = true; await act("learn.suggestion", { id: item!.id, suggestion: sub, take: false });
        v.msg = `Rejected. ${by} is told once, and it is not suggested again.`; return;
      }
      case "cagtog": if (v.conn) v.conn.ag[d.v!] = !v.conn.ag[d.v!]; return;
      case "connectgo": {
        const c = v.conn!;
        const r = c.existing ? { ok: true, id: c.existing } : await act("learn.connect", { name: c.name, addr: c.addr, agents: Object.keys(c.ag).filter((k) => c.ag[k]) });
        c.done = true; c.existing = r.id || c.existing; return;
      }
      case "openconn": v.nav = id || null; v.conn = null; await hydrate(v.nav); return;
      case "key": ctx.onOpen({ kind: "vault", id: item!.id }); return;
      case "ledger": ctx.onOpen({ kind: "ledger", id: String(id) }); return;
      case "learn": ctx.onOpen({ kind: "learn", id: String(id) }); return;
    }
  }

  const onClick = (e: { target: unknown }) => {
    const t = e.target as { closest?: (s: string) => Element | null } | null;
    const b = t?.closest ? (t.closest("[data-a]") as unknown as Click | null) : null;
    if (!b) return;
    const a = b.dataset.a!, id = b.dataset.id;
    run(press(a, id, b.dataset).then(() => { ctx.onAction({ type: a, id }); }), a.startsWith("x."));
  };
  /** Typed words are kept by the panel and drawn again by it; typing draws nothing. */
  const onInput = (e: { target: unknown }) => {
    const t = e.target as { dataset?: { in?: string }; value?: string } | null;
    if (t?.dataset?.in) links.input(t.dataset.in, t.value ?? "");
  };
  el.addEventListener("click", onClick);
  el.addEventListener("input", onInput);

  /** The one composer speaks here. True when a sentence was understood. */
  function say(text: string): boolean {
    const q = text.trim();
    if (!q || !ready) return false;
    let r: RegExpMatchArray | null;
    if (v.nav && v.nav !== "connect") {
      const it = get(v.nav)!;
      run(act("learn.say", { id: it.id, text: q }).then((d) => { if (d.ok) v.msg = `Done. ${it.name} is now at ${d.msg || "a new version"}: “${q}”. The old version is kept.`; }));
      return true;
    }
    if (/^add (?:a |an )?(?:new )?connector\b/i.test(q)) { v.msg = "Which one? Say connect and its name, for example connect our Linear, or paste its address."; draw(); return true; }
    if ((r = q.match(/^connect (?:our |the |to )?(.+)/i))) {
      const n = nameOf(r[1]!);
      run(probe(n).then((c) => { links.close(); v.conn = c; v.nav = "connect"; v.msg = null; }));
      return true;
    }
    if ((r = q.match(/^learn (.+)/i))) {
      const n = nameOf(r[1]!), hit = v.items.find((a) => a.kind === "app" && a.name.toLowerCase() === n.toLowerCase());
      ctx.onOpen(hit ? { kind: "learn", id: hit.id } : { kind: "learn", id: "new", view: n });
      return true;
    }
    if ((r = q.match(/^teach (\w+) how (?:we |to )?(.+)/i)) && v.agents.some((a) => a.name.toLowerCase() === r![1]!.toLowerCase())) {
      const ag = v.agents.find((a) => a.name.toLowerCase() === r![1]!.toLowerCase())!;
      const what = r[2]!.replace(/[.]$/, "");
      run(act("learn.teach", { agent: ag.id, what }).then((d) => { if (!d.ok) return; v.nav = d.id || null; v.msg = `${ag.name} wrote a draft from how you work and it is in testing. Say what to change if it misses.`; }));
      return true;
    }
    if ((r = q.match(/^share (.+?) with everyone/i))) {
      const it = fuzzy(r[1]!);
      if (it) {
        v.nav = it.id;
        run(act(reachAct(it), { id: it.id, reach: "everyone" }).then((d) => { if (!d.ok && d.msg === "ask") v.askShare = it.id; else if (d.ok) v.msg = `${it.name} is shared with everyone here.`; }));
        return true;
      }
    }
    if ((r = q.match(/^(?:stop using|retire|archive) (.+)/i))) {
      const it = fuzzy(r[1]!);
      if (it) { run(press("retire", it.id, {})); return true; }
    }
    return false;
  }
  function fuzzy(q: string): Item | null {
    const stop = ["the", "old", "our", "app", "skill", "connection", "with", "everyone", "using", "stop", "share", "retire", "archive", "connector", "a", "to"];
    const w = q.toLowerCase().split(/[^a-z0-9]+/).filter((x) => x.length > 2 && !stop.includes(x));
    let best: Item | null = null, bs = 0;
    for (const it of v.items) {
      const n = (it.name + " " + it.line).toLowerCase(); let s = 0;
      for (const x of w) { if (it.name.toLowerCase().includes(x)) s += 3; else if (n.includes(x)) s += 1; }
      if (s > bs) { bs = s; best = it; }
    }
    return best;
  }

  start().then(() => { const w1 = ctx.data.watch("learn.skills", {}, () => { load().then(redraw, () => undefined); }); const w1b = ctx.data.watch("learn.connectors", {}, () => { load().then(redraw, () => undefined); }); const w2 = isRec() ? ctx.data.watch("learn.record", { id: ctx.id ?? "" }, (x) => { rec = x as AppRecord | null; draw(); }) : () => {}; unwatch = () => { w1(); w1b(); w2(); }; }, () => { v.msg = "This did not load. Try again."; ready = true; draw(); });

  return {
    way(id) {
      if (!id) run(press("back", "", {}));
    },
    update(next) {
      ctx = { ...ctx, ...next };
      init().then(() => (isRec() ? load() : undefined)).then(draw);
    },
    say,
    hint: () => (v.nav && v.nav !== "connect" ? "Ask or change this" : ctx.view === "apps" ? "Ask or change Apps" : "Ask or change Skills & Connectors"),
    unmount() { alive = false; unwatch(); el.removeEventListener("click", onClick); el.removeEventListener("input", onInput); el.innerHTML = ""; },
  };
}
