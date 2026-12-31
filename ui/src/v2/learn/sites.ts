// Which websites an agent's browser may use, and what each agent may do there. Only a person can change these; the server enforces that.
import { act, acts, button, field, get, heading, note, text, type Host, type Panel } from "./host.ts";

type Right = "off" | "read" | "act";
type Runs = "chrome" | "computers" | "both";
interface Site { id: string; host: string; runsIn: Runs; rights: { agentId: string; right: "read" | "act" }[] }
interface Draft { id: string; host: string; runsIn: Runs; rights: Record<string, Right> }

const RUNS: [Runs, string][] = [["chrome", "My Chrome"], ["computers", "Agent computers"], ["both", "Both"]];
const RIGHTS: [Right, string][] = [["off", "No access"], ["read", "Read only"], ["act", "Act"]];
export const ALWAYS_HELD = "Sends, posts, payments and deletes are always held for you to approve, whatever an agent may do.";

/** The site's name from what a person typed, or "" when it is not one. */
export function hostOf(raw: string): string {
  let s = raw.trim().toLowerCase();
  if (!s || /[\s*]/.test(s)) return "";
  if (s.includes("://")) {
    try { s = new URL(s).hostname; } catch { return ""; }
  } else s = s.replace(/[/?#].*$/, "").replace(/:\d+$/, "");
  s = s.replace(/\.$/, "");
  return /^[a-z0-9.-]+$/.test(s) && !s.startsWith(".") && !s.includes("..") && (s === "localhost" || s.includes(".")) ? s : "";
}

export function sitesPanel(h: Host): Panel {
  let sites: Site[] | null = null, agents: { agentId: string; name: string }[] = [], draft: Draft | null = null, asking = "";
  const nameOf = (id: string) => agents.find((a) => a.agentId === id)?.name ?? "An agent that is gone";
  const label = <T extends string>(list: [T, string][], k: T) => list.find((x) => x[0] === k)?.[1] ?? "";

  async function load(): Promise<void> {
    sites = (await get<{ sites: Site[] }>(h, "learn.sites"))?.sites ?? [];
    agents = (await get<{ agents: { agentId: string; name: string }[] }>(h, "learn.agents"))?.agents ?? [];
  }

  async function save(d: Draft): Promise<void> {
    const host = d.id ? d.host : hostOf(d.host);
    if (!host) { panel.msg = "Give the site's address, like app.example.com."; return; }
    const rights = Object.entries(d.rights).filter(([, r]) => r !== "off").map(([agentId, right]) => ({ agentId, right }));
    await act(h, "learn.site.set", { host, runsIn: d.runsIn, rights });
    draft = null;
    await load();
    panel.msg = "Saved.";
  }

  const row = (s: Site): string => {
    const who = s.rights.map((r) => `${nameOf(r.agentId)}: ${label(RIGHTS, r.right)}`).join(", ") || "No agent has access";
    const confirm = asking === s.id ? `<div class="ask2"><p>Remove the rule for ${text(s.host)}?</p>${acts(button("x.removesiteyes", "Remove", { id: s.id, cls: "pri" }), button("x.keep", "Keep it"))}</div>` : "";
    return `<div class="cr"><div><b>${text(s.host)}</b><span>${text(who)}</span><span class="dim">${text(label(RUNS, s.runsIn))}</span></div>${acts(button("x.editsite", "Change", { id: s.id }), button("x.removesite", "Remove", { id: s.id }))}</div>${confirm}`;
  };
  const form = (d: Draft): string => {
    const where = acts(...RUNS.map(([v, t]) => button("x.runs", t, { id: v, on: d.runsIn === v })));
    const each = agents.map((a) => `<div class="cr"><div><b>${text(a.name)}</b></div>${acts(...RIGHTS.map(([v, t]) => button("x.right", t, { id: a.agentId, v, on: (d.rights[a.agentId] ?? "off") === v })))}</div>`).join("");
    return `${d.id ? `<h2 class="h2">${text(d.host)}</h2>` : field("host", "Site", d.host)}<p class="wh">Where it runs</p>${where}<p class="wh">What each agent may do</p>${each}<p class="wh dim">${ALWAYS_HELD}</p>${acts(button("x.save", "Save", { cls: "pri" }), button("x.keep", "Cancel"))}`;
  };

  const panel: Panel = {
    msg: "",
    load,
    html() {
      const top = heading("Browser sites");
      if (!sites) return top + note(panel.msg);
      if (draft) return top + form(draft) + note(panel.msg);
      return `${top}<p class="wh dim">${ALWAYS_HELD}</p>${sites.map(row).join("") || '<p class="wh dim">No site rules yet.</p>'}${acts(button("x.newsite", "Add a site"))}${note(panel.msg)}`;
    },
    input(name, value) {
      if (name === "host" && draft) draft.host = value;
    },
    async press(a, id, v) {
      panel.msg = "";
      if (a === "x.newsite") draft = { id: "", host: "", runsIn: "both", rights: {} };
      else if (a === "x.editsite") {
        const s = sites?.find((x) => x.id === id);
        if (s) draft = { id: s.id, host: s.host, runsIn: s.runsIn, rights: Object.fromEntries(s.rights.map((r) => [r.agentId, r.right])) };
      } else if (a === "x.runs" && draft) draft.runsIn = id as Runs;
      else if (a === "x.right" && draft && id) draft.rights[id] = v as Right;
      else if (a === "x.keep") { draft = null; asking = ""; }
      else if (a === "x.save" && draft) await save(draft);
      else if (a === "x.removesite") asking = id ?? "";
      else if (a === "x.removesiteyes" && asking === id && id) {
        await act(h, "learn.site.remove", { siteId: id });
        asking = "";
        await load();
      }
    },
  };
  return panel;
}
