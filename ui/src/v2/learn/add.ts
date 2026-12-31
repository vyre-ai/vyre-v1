// Add a connector: find it in the catalog, paste it, or import it from a settings file; enter its key; add it and check that it answers.
import { parseAddress, parseConfig, type ConnectionDraft } from "../../../../lib/mcp-import.ts";
import type { CatalogEntry } from "../../../../lib/mcp-registry.ts";
import { fromDraft, fromEntry, filled, problemOf, shortAddress, type Plan } from "./add-plan.ts";
import { addView } from "./add-view.ts";
import { check, type Checked } from "./health.ts";
import { act, callbackUri, get, NO_CALLBACK, type Host, type Panel } from "./host.ts";
import { itemName, keep } from "./store.ts";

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
}

export function addPanel(h: Host): Panel {
  const s: AddState = { way: "browse", q: "", entries: null, offline: false, paste: "", drafts: [], plan: null, typed: {}, who: "mine", canAddSpace: false, done: null, signIn: "" };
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
  function read(): void {
    const t = s.paste;
    s.paste = "";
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
    const r = forSpace
      ? await act<{ connection: { connectionId: string; name?: string } }>(h, "learn.mcp.add_space", { ...body, scope: "space", share: ["everyone"] })
      : await act<{ connection: { connectionId: string; name?: string } }>(h, "learn.mcp.add_mine", body);
    s.typed = {};
    s.plan = null;
    s.done = { title: p.title, connectionId: r.connection.connectionId, checked: { health: "unknown", words: "Added." } };
    let checked = await check(h, r.connection.name ?? p.name, undefined, oauth);
    if (p.url && !oauth && bare && checked.health === "key_refused") {
      await act(h, "learn.mcp.update", { connectionId: r.connection.connectionId, auth: "oauth" });
      checked = { health: "needs_signin", words: "This server signs in with your account." };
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
    },
    html: () => addView(s, typed, panel.msg),
    input(name, value) {
      if (name === "q") s.q = value;
      else if (name === "paste") s.paste = value;
      else s.typed[name] = value;
    },
    async press(a, id) {
      panel.msg = "";
      if (a === "x.way") { s.way = id as AddState["way"]; s.drafts = []; s.done = null; choose(null); }
      else if (a === "x.search") await search();
      else if (a === "x.pick") { const e = s.entries?.[Number(id)]; if (e) choose(fromEntry(e)); }
      else if (a === "x.read") read();
      else if (a === "x.file") await file();
      else if (a === "x.choose") { const d = s.drafts[Number(id)]; if (d) chooseDraft(d, s.way === "import" ? "import" : "paste"); }
      else if (a === "x.who") s.who = id === "space" ? "space" : "mine";
      else if (a === "x.other") { choose(null); s.done = null; s.signIn = ""; }
      else if (a === "x.go" && s.plan) await add();
      else if (a === "x.askadmin" && s.plan) await ask();
      else if (a === "x.signin" && s.done) await signIn();
    },
  };
  return panel;
}
