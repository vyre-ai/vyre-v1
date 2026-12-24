// The side panel's Vyre 2.0 entry: bundled by scripts/chrome-v2-build.mjs into apps/chrome/v2/v2.bundle.js and started by v2.js. It draws the Chrome surface over the worker's one allow-listed call (panel.call).
import { createLiveProvider } from "../provider/live.ts";
import type { Clock } from "../clock.ts";
import type { SurfaceAction, SurfaceTarget } from "../surface.ts";
import { mount } from "./index.ts";
import { cardDigest } from "./card-digest.ts";
import { createMaps } from "./live.ts";

interface Brief {
  goal: Record<string, unknown>;
  tasks: unknown[];
  waiting: unknown[];
  activity: unknown[];
  spend?: { totalMicros: number; byTool: unknown[]; byDay: unknown[]; byThread: unknown[] };
  names: Record<string, string>;
}

type Send = (m: Record<string, unknown>) => Promise<{ data?: unknown; error?: { code: string; message: string } } | undefined>;

// The extension has no runtime clock to hand a surface and this panel opens no stream, so the live provider gets a still clock (time at 0, nothing scheduled) and the page hands the surface its own timer for the side's five second read.
const still = { now: () => 0, later: () => () => undefined };

export function mountV2(el: HTMLElement, o: { send: Send; later: Clock["later"]; project: string; theme: "light" | "dark"; onAction(a: SurfaceAction): void; onOpen(t: SurfaceTarget): void }): { unmount(): void; push(m: { type?: string; card?: unknown; id?: string }): void } {
  // the worker tells this page when a hold appears or goes (held, held_gone); each is a change the surface follows by reading again
  const listeners = new Set<() => void>();
  const changes = { subscribe: (l: () => void) => (listeners.add(l), () => void listeners.delete(l)) };
  // What the worker's socket may answer is a few bridge operations, not capabilities: the goal is read with goal.brief and the chat with chat.thread. The surface asks the names it always asked (goals.get, chat.messages.list, ...) and this page answers them from those operations.
  let brief: Brief | null = null;
  const ask = async (m: Record<string, unknown>): Promise<unknown> => {
    const r = await o.send(m);
    if (!r || r.error) throw new Error(r?.error?.message ?? "No answer");
    return r.data;
  };
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    const i = (input ?? {}) as Record<string, unknown>;
    if (cap === "computers.chrome.held") {
      // the cards are the ones this Chrome holds, as its own worker knows them; once the agent asked to send, a card carries its ids and the digest this page works out from it (what Allow carries back)
      const r = (await ask({ type: "panel.held" })) as { cards?: Array<Record<string, unknown>> };
      const cards = [];
      for (const c of r.cards ?? []) {
        const rows = Array.isArray(c["rows"]) ? c["rows"] : [];
        const ready = typeof c["taskId"] === "string" && typeof c["holdId"] === "string";
        cards.push({ id: c["id"], kind: c["kind"], why: c["why"], summary: c["summary"], requests: rows, ...(ready ? { taskId: c["taskId"], holdId: c["holdId"], digest: await cardDigest({ kind: c["kind"], summary: c["summary"], requests: rows }) } : {}) });
      }
      return { connected: true, cards };
    }
    if (cap === "goals.get") {
      brief = (await ask({ type: "panel.brief", goalId: i["goalId"] })) as Brief;
      return { goal: brief.goal, tasks: brief.tasks, waiting: brief.waiting, activity: brief.activity };
    }
    if (cap === "engine.spend.by_project") {
      if (!brief?.spend) throw new Error("No money to show");
      return brief.spend;
    }
    if (cap === "agents.list") return { agents: Object.entries(brief?.names ?? {}).filter(([k]) => k.startsWith("agt_")).map(([agentId, name]) => ({ agentId, id: agentId, name })) };
    if (cap === "chat.messages.list") {
      const t = (await ask({ type: "panel.thread", threadId: i["threadId"] })) as { messages?: { id: string; text: string; at: number; author: { kind: string; id: string } }[] };
      return { messages: (t.messages ?? []).map((m) => ({ messageId: m.id, author: { kind: m.author.kind, id: m.author.id }, kind: "text", body: m.text, createdAt: m.at })) };
    }
    if (cap === "chat.post") return ask({ type: "panel.say", threadId: i["threadId"], text: i["body"] });
    // the switch for the person's agents is a bridge operation of this extension, asked of the worker by its own message
    const agents = cap === "agents.state" || cap === "agents.open" || cap === "agents.close";
    const r = await o.send(agents ? { type: "panel.agents", ...(cap === "agents.state" ? {} : { open: cap === "agents.open" }) } : { type: "panel.call", cap, input });
    if (!r || r.error) throw new Error(r?.error?.message ?? "No answer");
    return r.data;
  };
  const data = createLiveProvider({ call, changes }, createMaps(call), still);
  const s = mount(el, { now: still.now, later: o.later, view: "side", id: o.project, theme: o.theme, data, onAction: o.onAction, onOpen: o.onOpen });
  return {
    unmount: () => s.unmount(),
    push: (m) => {
      if (m && (m.type === "held" || m.type === "held_gone")) listeners.forEach((l) => l());
    },
  };
}
