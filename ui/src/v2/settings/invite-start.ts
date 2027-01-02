// Where an invited person starts: groups, channels, projects and agents, picked before the link is made. Everyone already starts in the first channel, so that one is not offered.
import type { Dyn } from "./dyn.ts";
import { esc as E } from "./esc.ts";
import type { Maps } from "./own-parts.ts";

export const mapsInviteStart: Maps = {
  get: {
    "invite.channels": { cap: "channels.list", input: () => ({}) },
    "invite.home": { cap: "channels.home", input: () => ({}) },
    "invite.projects": { cap: "projects.list", input: () => ({}) },
    "invite.agents": { cap: "agents.list", input: () => ({ section: "space" }) },
  },
};

type Kind = "groups" | "channels" | "projects" | "agents";
const KINDS: readonly [Kind, string][] = [["groups", "Groups"], ["channels", "Channels"], ["projects", "Projects"], ["agents", "Agents they can use"]];
interface Choice { id: string; name: string }

export function makeInviteStart(c: { ask(q: string): Promise<Dyn>; redraw(): void; pw(label: string, action: string, attrs?: string, cls?: string): string; L(html: string, cls?: string): string }) {
  const { ask, redraw, pw, L } = c;
  let open = false, choices: Record<Kind, Choice[]> | null = null, picked = new Map<string, Kind>();

  async function load(): Promise<void> {
    const quiet = (q: string) => ask(q).catch(() => null);
    const [g, ch, home, pr, ag] = await Promise.all([quiet("settings.teams"), quiet("invite.channels"), quiet("invite.home"), quiet("invite.projects"), quiet("invite.agents")]);
    const first = home?.channel?.channelId;
    choices = {
      groups: (g?.groups ?? []).filter((x: Dyn) => x.id !== "grp_everyone").map((x: Dyn) => ({ id: x.id, name: x.name })),
      channels: (ch?.channels ?? []).filter((x: Dyn) => !x.archived && x.channelId !== first && x.recordId === undefined).map((x: Dyn) => ({ id: x.channelId, name: `#${x.name}` })),
      projects: (pr?.projects ?? []).map((x: Dyn) => ({ id: x.projectId, name: x.title })),
      agents: (ag?.agents ?? []).filter((x: Dyn) => x.kind !== "assistant").map((x: Dyn) => ({ id: x.agentId, name: x.name })),
    };
    redraw();
  }

  return {
    reset(): void { open = false; picked = new Map(); choices = null; },
    /** What the invite is made with: only the kinds something was picked in. */
    input(): Partial<Record<Kind, string[]>> {
      const out: Partial<Record<Kind, string[]>> = {};
      for (const [id, kind] of picked) (out[kind] ??= []).push(id);
      return out;
    },
    press(id: string): void {
      if (id === "") { open = !open; if (open && !choices) void load(); }
      else {
        const [kind, key] = id.split(" ") as [Kind, string];
        if (!picked.delete(key)) picked.set(key, kind);
      }
      redraw();
    },
    html(): string {
      const n = picked.size;
      let h = L(`Everyone starts in the first channel. ${pw(open ? "Close the list" : n ? `And in ${n} more. Change` : "Choose where else they start", "tm-start", "", "q")}`);
      if (!open) return h;
      if (!choices) return h + L("Reading the choices.", "g");
      const rows = KINDS.filter(([k]) => choices![k].length).map(([kind, title]) => L(title, "g") + choices![kind].map((x) => L(pw(`${picked.has(x.id) ? "✓ " : ""}${E(x.name)}`, "tm-start", `data-id="${E(`${kind} ${x.id}`)}" aria-pressed="${picked.has(x.id)}"`, picked.has(x.id) ? "on" : "q"))).join("")).join("");
      return h + `<div class="vs-d" style="max-height:240px;overflow:auto">${rows || L("There is nothing else to add them to yet.", "g")}</div>`;
    },
  };
}
