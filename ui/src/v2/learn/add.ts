// Add a connector: find it in the catalog, paste it, or import it from a settings file; enter its key; add it and check that it answers.
import { parseAddress, parseConfig, type ConnectionDraft } from "../../../../lib/mcp-import.ts";
import type { CatalogEntry } from "../../../../lib/mcp-registry.ts";
import { fromDraft, fromEntry, filled, problemOf, shortAddress, type Plan } from "./add-plan.ts";
import { addView } from "./add-view.ts";
import { check, type Checked } from "./health.ts";
import { act, callbackUri, get, NO_CALLBACK, type Host, type Panel } from "./host.ts";
import { itemName, keep } from "./store.ts";
import { githubLink, needsAgent, type Agent, type LinkPlan } from "./link.ts";

export type Entry = CatalogEntry & { allowed?: boolean };
export interface AddState {
  way: "browse" | "paste" | "import";
  q: string;
  entries: Entry[] | null;
  offline: boolean;
  paste: string;
  drafts: ConnectionDraft[];
  plan: Plan | null;
  typed: Record<string, string>;
  who: "mine" | "space";
  canAddSpace: boolean;
  done: { title: string; connectionId: string; checked: Checked } | null;
  signIn: string;
  /** what a pasted GitHub link turned out to be */
  link: LinkPlan | null;
  agents: Agent[];
  agent: string;
  /** the connection that was just added and asked for a key: the key replaces it */
  keyFor: string;
}

export function addPanel(h: Host): Panel {
  const s: AddState = { way: "browse", q: "", entries: null, offline: false, paste: "", drafts: [], plan: null, typed: {}, who: "mine", canAddSpace: false, done: null, signIn: "", link: null, agents: [], agent: "", keyFor: "" };
  const typed = (i: number): string => s.typed[`k${i}`] ?? (s.plan?.asks[i]?.found ?? "");

  const choose = (p: Plan | null): void => { s.plan = p; s.typed = {}; s.who = "mine"; };
  const chooseDraft = (d: ConnectionDraft, source: "paste" | "import"): void => {
    const problem = problemOf(d);
    if (problem) { choose(null); panel.msg = problem; } else choose(fromDraft(d, source));
  };
  const take = (drafts: ConnectionDraft[], source: "paste" | "import"): void => {
    s.drafts = drafts;
    if (drafts.length === 1) chooseDraft(drafts[0]!, source);
  };

  async function search(): Promise<void> {
    const r = await get<{ entries: Entry[]; offline?: boolean }>(h, "learn.registry", { ...(s.q.trim() ? { q: s.q.trim() } : {}), limit: 30 });
    s.entries = (r?.entries ?? []).filter((e) => e.remote || e.package);
    s.offline = !!r?.offline;
  }
  /** What was pasted may hold a key: it is read once and not kept or drawn again. */
  async function read(): Promise<void> {
    const t = s.paste;
    s.paste = "";
    const link = githubLink(t);
    if (link) {
      s.link = (await act<{ plan: LinkPlan }>(h, "learn.link.read", { url: link })).plan;
      s.who = "mine";
      return;
    }
    const found = parseAddress(t);
    if (found?.length) take(found, "paste");
    else panel.msg = "That was not understood. Paste a server address, a command or its settings.";
  }
  async function file(): Promise<void> {
    const pick = h.ctx().pickFile;
    if (!pick) { panel.msg = "Choosing a file does not work here. Paste its text instead."; return; }
    const f = (await pick({ accept: ".json,.toml", multiple: false }))?.[0];
    if (!f) return;
    const r = parseConfig(await f.text());
    if (r.error || !r.drafts.length) panel.msg = r.error ?? "No servers were found in that file.";
    else take(r.drafts, "import");
  }

  async function install(): Promise<void> {
    const p = s.link!;
    const who = s.who === "space" ? { for: "space" } : needsAgent(p) ? { for: "agent", agentId: s.agent } : { for: "me" };
    await act(h, "learn.link.apply", { planId: p.planId, ...who });
    s.link = null;
    const words = p.kind === "skill" ? "Added. Your agents can use it." : "Added.";
    s.done = { title: p.name, connectionId: "", checked: { health: "ok", words } };
  }

  /** A second server from the same place would get the same name, so it gets a number. */
  async function send(forSpace: boolean, body: { name: string }): Promise<{ connection: { connectionId: string; name?: string } }> {
    for (let n = 1; ; n++) {
      const name = n === 1 ? body.name : `${body.name}-${n}`;
      try {
        return forSpace
          ? await act(h, "learn.mcp.add_space", { ...body, name, scope: "space", share: ["everyone"] })
          : await act(h, "learn.mcp.add_mine", { ...body, name });
      } catch (e) {
        if (n >= 9 || !/already exists/i.test((e as Error).message)) throw e;
      }
    }
  }

  async function drop(): Promise<void> {
    if (!s.keyFor) return;
    await act(h, "learn.mcp.forget", { connectionId: s.keyFor });
    s.keyFor = "";
  }

  async function add(): Promise<void> {
    const p = s.plan!;
    const missing = p.asks.find((a, i) => a.required && !typed(i).trim());
    if (missing) { panel.msg = `Fill in ${missing.key}.`; return; }
    const forSpace = s.who === "space";
    const secrets = p.asks.map((a, i) => ({ key: a.key, value: typed(i).trim(), secret: a.secret })).filter((x) => x.secret && x.value);
    const handles = await keep(h, p.name, forSpace, secrets);
    const { env, headers } = filled(p, (i) => typed(i).trim(), handles);
    const bare = !Object.keys(headers).length;
    const oauth = p.oauth && bare && !!p.url;
    const body = {
      name: p.name, title: p.title, ...(p.url ? { url: p.url } : { command: p.command, args: p.args }),
      ...(Object.keys(env).length ? { env } : {}), ...(bare ? {} : { headers }), ...(oauth ? { auth: "oauth" } : {}),
      source: p.source, ...(p.sourceRef ? { sourceRef: p.sourceRef } : {}),
    };
    const retried = !!s.keyFor;
    await drop();
    const r = await send(forSpace, body);
    s.typed = {};
    s.plan = null;
    s.done = { title: p.title, connectionId: r.connection.connectionId, checked: { health: "unknown", words: "Added." } };
    let checked = await check(h, r.connection.name ?? p.name, undefined, oauth);
    // refused with no key, or with the one just typed: it may want a key or a sign-in, and only the person knows which
    if (p.url && !oauth && (bare || retried) && checked.health === "key_refused") {
      s.keyFor = r.connection.connectionId;
      s.done = null;
      s.plan = { ...p, headers: {}, asks: [{ key: "Authorization", label: "Key", into: "header", secret: true, required: true, prefix: "Bearer " }] };
      panel.msg = retried ? "The server refused that key." : "The server asks for a key.";
      return;
    }
    s.done.checked = checked;
  }

  /** No key goes with the request: only what it is and where it answers. */
  async function ask(): Promise<void> {
    const p = s.plan!;
    await act(h, "learn.ask", {
      name: itemName(p.name, "key"),
      ...(p.asks.length ? { fields: p.asks.map((a) => a.key.replace(/[^A-Za-z0-9_]+/g, "_")) } : {}),
      reason: `Add ${p.title} for everyone in the Space: ${shortAddress(p)}`,
    });
    s.typed = {};
    s.plan = null;
    panel.msg = "Asked the admins to add it for the team.";
  }

  async function signIn(): Promise<void> {
    const redirectUri = callbackUri();
    if (!redirectUri) { panel.msg = NO_CALLBACK; return; }
    s.signIn = (await act<{ authUrl: string }>(h, "learn.mcp.signin", { connectionId: s.done!.connectionId, redirectUri })).authUrl;
  }

  const panel: Panel = {
    msg: "",
    async load() {
      s.canAddSpace = !!(await get<{ canAddSpace?: boolean }>(h, "learn.home"))?.canAddSpace;
      s.agents = (await get<{ agents: Agent[] }>(h, "learn.agents"))?.agents ?? [];
      s.agent = s.agents[0]?.agentId ?? "";
    },
    html: () => addView(s, typed, panel.msg),
    input(name, value) {
      if (name === "q") s.q = value;
      else if (name === "paste") s.paste = value;
      else s.typed[name] = value;
    },
    async press(a, id) {
      panel.msg = "";
      if (a === "x.way") { s.way = id as AddState["way"]; s.drafts = []; s.done = null; s.link = null; choose(null); }
      else if (a === "x.search") await search();
      else if (a === "x.pick") { const e = s.entries?.[Number(id)]; if (e) choose(fromEntry(e)); }
      else if (a === "x.read") await read();
      else if (a === "x.file") await file();
      else if (a === "x.choose") { const d = s.drafts[Number(id)]; if (d) chooseDraft(d, s.way === "import" ? "import" : "paste"); }
      else if (a === "x.who") s.who = id === "space" ? "space" : "mine";
      else if (a === "x.agent") s.agent = id ?? "";
      else if (a === "x.other") { await drop(); choose(null); s.link = null; s.done = null; s.signIn = ""; }
      else if (a === "x.oauth" && s.keyFor) {
        await act(h, "learn.mcp.update", { connectionId: s.keyFor, auth: "oauth" });
        s.done = { title: s.plan!.title, connectionId: s.keyFor, checked: { health: "needs_signin", words: "This server signs in with your account." } };
        s.keyFor = ""; s.plan = null;
      }
      else if (a === "x.go" && s.link) await install();
      else if (a === "x.go" && s.plan) await add();
      else if (a === "x.askadmin" && s.plan) await ask();
      else if (a === "x.signin" && s.done) await signIn();
    },
  };
  return panel;
}
