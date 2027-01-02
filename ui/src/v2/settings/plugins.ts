// Plugins for agents on the Team page, for an admin: add a marketplace and say whether it is allowed, find a plugin and install it into the Space or one agent, and turn off, set up or remove
// what is installed. A plugin's code runs only in the agent's sandbox, and a secret option takes a Vault handle, never the value.
import { holdsRole } from "./holds-role.ts";
import type { LiveMap } from "../provider/types.ts";
import { esc as E } from "./esc.ts";
import type { Maps, Own, OwnDef, Part } from "./own-parts.ts";

interface Market { marketplaceId: string; name: string; owner: string; plugins: number; allowed: boolean; warnings: string[] }
interface Option { key: string; title: string; description?: string; sensitive: boolean }
interface Plugin {
  pluginId: string; name: string; scope: "space" | "agent"; agentId?: string; description?: string; enabled: boolean;
  parts: { skills: string[]; commands: string[]; agents: string[]; hooks: number; mcpServers: string[] };
  userConfig: Option[]; config: Record<string, string>; warnings: string[];
}
interface Found {
  marketplaceId: string; marketplace: string; name: string; description?: string; allowed: boolean;
  installed: { scope: string; agentId?: string }[];
}
interface Agent { agentId: string; name: string }

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const why = (e: unknown): string => String(obj(e)["message"] ?? "").trim();
const passing = (cap: string): LiveMap => ({ cap, input: (i) => obj(i) });

export const mapsPlugins: Maps = {
  get: { "plug.markets": passing("plugins.marketplaces.list"), "plug.list": passing("plugins.list"), "plug.find": passing("plugins.browse"), "plug.agents": passing("agents.list") },
  act: {
    "plug.market-add": { cap: "plugins.marketplace.add" },
    "plug.market-again": { cap: "plugins.marketplace.refresh" },
    "plug.market-remove": { cap: "plugins.marketplace.remove" },
    "plug.allow": { cap: "plugins.allow.set" },
    "plug.install": { cap: "plugins.install" },
    "plug.remove": { cap: "plugins.uninstall" },
    "plug.on": { cap: "plugins.set_enabled" },
    "plug.options": { cap: "plugins.config.set" },
    "plug.agent": { cap: "plugins.agent_template.use" },
  },
};

const count = (n: number, one: string): string => (n ? `${n} ${one}${n === 1 ? "" : "s"}` : "");
const brings = (p: Plugin["parts"]): string =>
  [count(p.skills.length, "skill"), count(p.commands.length, "command"), count(p.agents.length, "sub-agent"), count(p.hooks, "hook"), count(p.mcpServers.length, "tool server")]
    .filter(Boolean).join(", ") || "nothing Vyre knows";

function make(c: Part): Own {
  const { ask, act, redraw, L, pw, btn, inp } = c;
  let admin = false, busy = false, note = "";
  let markets: Market[] | null = null, installed: Plugin[] = [], agents: Agent[] = [];
  let found: Found[] | null = null, total = 0, finding = false, words_ = "", target = "space";
  let adding = false, source = "", open = "", confirm = "";
  let typed: Record<string, string> = {};

  async function read(): Promise<void> {
    const soft = (q: string, i?: unknown) => ask(q, i).catch(() => null);
    const me = await soft("settings.whoami");
    admin = holdsRole(me?.roles as string[] | undefined, "owner", "admin");
    if (!admin) { redraw(); return; }
    const [m, p, a] = await Promise.all([soft("plug.markets", {}), soft("plug.list", {}), soft("plug.agents", {})]);
    markets = m?.marketplaces && p?.plugins ? (m.marketplaces as Market[]) : null;
    installed = (p?.plugins ?? []) as Plugin[];
    agents = (a?.agents ?? []) as Agent[];
    if (finding && markets) await search();
    redraw();
  }

  async function search(): Promise<void> {
    const out = await ask("plug.find", words_.trim() ? { q: words_.trim() } : {}).catch((e) => { note = `The list could not be read. ${why(e)}`.trim(); return null; });
    found = (out?.plugins ?? null) as Found[] | null;
    total = Number(out?.total ?? 0);
  }

  /** One change, then read again. Says what did not happen when it is refused. */
  async function change(failed: string, name: string, input: Record<string, unknown>, done?: () => void): Promise<void> {
    if (busy) return;
    busy = true; note = ""; redraw();
    try { await act(name, input); confirm = ""; done?.(); } catch (e) { note = `${failed} ${why(e)}`.trim(); }
    busy = false;
    await read();
  }

  const id = (v: string): string => `data-id="${E(v)}"`;
  const agentName = (a: string): string => agents.find((x) => x.agentId === a)?.name ?? "one agent";
  const placeName = (): string => (target === "space" ? "the whole Space" : agentName(target));
  const sure = (key: string, text: string, label: string, action: string, arg: string): string =>
    confirm === key ? L(`${text} ${btn(label, action, id(arg), "pri")} ${pw("Keep it", "plug-cancel", "", "q")}`) : "";

  function market(m: Market): string {
    const i = id(m.marketplaceId);
    let out = L(`${E(m.name)}. ${count(m.plugins, "plugin") || "No plugins"}, by ${E(m.owner)}. ${m.allowed ? "Allowed" : "Not allowed"}. ${pw(m.allowed ? "Stop allowing" : "Allow", "plug-allow", i, "q")} ${pw("Fetch again", "plug-again", i, "q")} ${pw("Remove", "plug-ask", id(`m:${m.marketplaceId}`), "q")}`);
    if (m.warnings.length) out += L(E(m.warnings.join(" ")), "g");
    return out + sure(`m:${m.marketplaceId}`, `Remove ${E(m.name)}? Plugins already installed from it stay.`, "Remove", "plug-drop", m.marketplaceId);
  }

  function inside(p: Plugin): string {
    let out = p.description ? L(E(p.description), "g") : "";
    const list = (label: string, names: string[]) => { if (names.length) out += L(`${label}: ${E(names.join(", "))}`, "g"); };
    list("Skills", p.parts.skills);
    list("Commands", p.parts.commands.map((x) => `/${p.name}:${x}`));
    list("Tool servers", p.parts.mcpServers);
    for (const a of p.parts.agents) out += L(`Sub-agent ${E(a)}. ${pw("Make an agent from it", "plug-agent", id(a), "q")}`);
    if (p.warnings.length) out += L(E(p.warnings.join(" ")), "g");
    for (const u of p.userConfig)
      out += L(`${E(u.title)}${u.sensitive ? " (a secret: its Vault handle, such as #Name.field)" : ""}: ${inp(`plug-opt:${u.key}`, "", typed[u.key] ?? p.config[u.key] ?? "")}`);
    if (p.userConfig.length) out += L(btn("Save options", "plug-save", id(p.pluginId)));
    return out;
  }

  function row(p: Plugin): string {
    const i = id(p.pluginId);
    const where = p.scope === "space" ? "Whole Space" : `Only ${agentName(p.agentId ?? "")}`;
    let out = L(`${E(p.name)}. ${pw(open === p.pluginId ? "Close" : "Look inside", "plug-open", i, "q")} ${pw(p.enabled ? "Turn off" : "Turn on", "plug-turn", i, "q")} ${pw("Remove", "plug-ask", id(`p:${p.pluginId}`), "q")}`);
    out += L(`${E(where)}. Brings ${brings(p.parts)}.${p.enabled ? "" : " Off."}`, "g");
    out += sure(`p:${p.pluginId}`, `Remove ${E(p.name)}? Its skills, commands and tools go with it.`, "Remove", "plug-uninstall", p.pluginId);
    return out + (open === p.pluginId ? inside(p) : "");
  }

  function offer(f: Found): string {
    const key = `${f.marketplaceId}|${f.name}`;
    const here = f.installed.some((x) => (target === "space" ? x.scope === "space" : x.agentId === target));
    const press_ = here ? " Installed." : f.allowed ? ` ${pw("Install", "plug-ask", id(`i:${key}`), "q")}` : " Not allowed.";
    let out = L(`${E(f.name)}. ${E(f.marketplace)}.${press_}`);
    if (f.description) out += L(E(f.description), "g");
    return out + sure(`i:${key}`, `Install ${E(f.name)} into ${E(placeName())}? Its code runs in the agent's sandbox.`, "Install", "plug-install", key);
  }

  function finder(): string {
    if (!finding) return L(pw("Find a plugin to install", "plug-find", "", "q"));
    const places: [string, string][] = [["space", "The whole Space"], ...agents.map((a): [string, string] => [a.agentId, a.name])];
    let out = L(`Install into: ${places.map(([k, t]) => pw(E(t), "plug-into", `${id(k)} aria-pressed="${k === target}"`, k === target ? "" : "q")).join(", ")}.`);
    out += L(`${inp("plug-words", "Search plugins", words_)} ${btn("Search", "plug-search")} ${pw("Close", "plug-shut", "", "q")}`);
    if (!found) return out;
    out += found.length ? found.map(offer).join("") : L("Nothing to install.", "g");
    return out + (total > found.length ? L(`Showing ${found.length} of ${total}. Search to see others.`, "g") : "");
  }

  return {
    load: read,
    html() {
      if (!admin) return "";
      const head = `<p class="vs-sub">Plugins for agents</p>`;
      if (!markets) return head + L(`Plugins could not be read. ${pw("Try again", "plug-retry", "", "q")}`, "g");
      let out = head + L("Skills, commands and tools for agents, from a marketplace. They run in the agent's sandbox.", "g");
      out += installed.length ? installed.map(row).join("") : L("No plugins installed.", "g");
      out += L("Marketplaces", "g") + (markets.length ? markets.map(market).join("") : L("None added yet.", "g"));
      out += adding
        ? L(`${inp("plug-source", "Git address or folder on this server", source)} ${btn("Add and allow", "plug-add", "", "pri")} ${pw("Cancel", "plug-cancel", "", "q")}`)
        : L(pw("Add a marketplace", "plug-adding", "", "q"));
      if (markets.length) out += finder();
      return out + (note ? L(E(note)) : "");
    },
    press(name, arg) {
      const p = installed.find((x) => x.pluginId === arg);
      const m = markets?.find((x) => x.marketplaceId === arg);
      if (name === "retry") void read();
      else if (name === "ask") { confirm = arg; note = ""; redraw(); }
      else if (name === "cancel") { confirm = ""; adding = false; note = ""; redraw(); }
      else if (name === "adding") { adding = true; note = ""; redraw(); }
      else if (name === "add") {
        if (!source.trim()) { note = "Give its git address or folder first."; redraw(); return; }
        void change("It was not added.", "plug.market-add", { source: source.trim() }, () => { adding = false; source = ""; });
      }
      else if (name === "allow" && m) void change("That was not changed.", "plug.allow", { kind: "marketplace", marketplace: m.name, allowed: !m.allowed });
      else if (name === "again" && m) void change("It was not fetched.", "plug.market-again", { marketplaceId: arg });
      else if (name === "drop" && m) void change("It was not removed.", "plug.market-remove", { marketplaceId: arg });
      else if (name === "open") { open = open === arg ? "" : arg; typed = {}; note = ""; redraw(); }
      else if (name === "turn" && p) void change("That was not changed.", "plug.on", { pluginId: arg, enabled: !p.enabled });
      else if (name === "uninstall" && p) void change("It was not removed.", "plug.remove", { pluginId: arg }, () => { open = ""; });
      else if (name === "save" && p) {
        if (!Object.keys(typed).length) { note = "Change an option first."; redraw(); return; }
        void change("The options were not saved.", "plug.options", { pluginId: arg, config: typed }, () => { typed = {}; note = "Options saved."; });
      }
      else if (name === "agent") void change("No agent was made.", "plug.agent", { pluginId: open, name: arg }, () => { note = "Agent made. It is on your Team now."; });
      else if (name === "find") { finding = true; note = ""; void search().then(redraw); }
      else if (name === "shut") { finding = false; found = null; confirm = ""; redraw(); }
      else if (name === "into") { target = arg; confirm = ""; redraw(); }
      else if (name === "search") { note = ""; confirm = ""; void search().then(redraw); }
      else if (name === "install") {
        const [marketplaceId, plugin] = [arg.slice(0, arg.indexOf("|")), arg.slice(arg.indexOf("|") + 1)];
        void change("It was not installed.", "plug.install", { marketplaceId, plugin, scope: target === "space" ? "space" : "agent", ...(target === "space" ? {} : { agentId: target }) }, () => { note = `${plugin} installed.`; });
      }
    },
    input(key, value) {
      if (key === "source") source = value;
      else if (key === "words") words_ = value;
      else if (key.startsWith("opt:")) typed[key.slice(4)] = value;
    },
  };
}

export const partPlugins: OwnDef = { page: "members", prefix: "plug", make };
