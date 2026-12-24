// The Chrome surface over the product's capabilities. The Overview and Spent are the goal surface's own map (goal.snap); the conversation is the goal's chat (chat.messages.list).
// What the product cannot answer yet (held cards, the thread list of a project, tab to project, stop for one thread, approve and hold by id) is in GAPS.md; those names fall back to the sample until it can.
import { whoName } from "../../../../lib/who.ts";
import type { LiveMap, LiveMaps } from "../provider/types.ts";
import { createMaps as goalMaps } from "../goal/live.ts";
import type { GoalsGet } from "../goal/live.ts";
import type { Capsule, Held, Msg, Side, Thread } from "./queries.ts";

type Call = (cap: string, input: unknown) => Promise<unknown>;
interface MessageRow { messageId: string; author: { kind: string; id: string }; kind: string; body: string; createdAt: number }

export function createMaps(call?: Call): LiveMaps {
  const goal = goalMaps(call);
  let known: Record<string, string> | null = null;
  const dir = async (): Promise<Record<string, string>> => {
    if (known) return known;
    if (!call) return {};
    try {
      const r = (await call("agents.list", {})) as { agents?: { id: string; name: string }[] };
      known = Object.fromEntries((r.agents ?? []).map((a) => [a.id, a.name]));
    } catch { // standard-ok: names fall back to the start of an id
      return {};
    }
    return known;
  };
  const gid = (i: unknown): unknown => ({ goalId: (i as { project?: string; id?: string; tab?: string }).project ?? (i as { id?: string }).id ?? (i as { tab?: string }).tab });
  const goals: LiveMap = { cap: "goals.get", input: gid };

  const messages = async (threadId: string | undefined, owner: string): Promise<Msg[]> => {
    if (!call || !threadId) return [];
    try {
      const r = (await call("chat.messages.list", { threadId, limit: 50 })) as { messages?: MessageRow[] };
      return (r.messages ?? []).map((m) => ({
        id: m.messageId,
        by: m.author.id === owner ? "you" : m.author.id,
        at: new Date(m.createdAt).toISOString().slice(0, 10),
        text: m.body,
        ...(m.kind === "system" || m.kind === "quiet" ? { line: true } : {}),
      }));
    } catch { // standard-ok: a chat that cannot be read shows no messages, never invented ones
      return [];
    }
  };

  /** What the person's own Chrome holds for them now (computers.chrome.held). Not connected, or nothing held, is no cards. */
  const heldNow = async (): Promise<Held[]> => {
    if (!call) return [];
    try {
      const r = (await call("computers.chrome.held", {})) as { cards?: HeldCard[] };
      return (r.cards ?? []).map(heldFromCard);
    } catch { // standard-ok: a read that fails shows no cards, never invented ones
      return [];
    }
  };

  return {
    get: {
      // this Chrome's switch for the person's agents: bridge operations of the extension, not Space capabilities (the panel page routes them to its worker)
      "chrome.agents": { cap: "agents.state", input: () => ({}), out: (a) => ({ open: (a as { open?: boolean } | null)?.open === true }) },
      "goal.snap": goal.get?.["goal.snap"] as LiveMap,
      "chrome.side": {
        ...goals,
        out: async (a): Promise<Side> => {
          const g = (a as GoalsGet).goal;
          const names = { ...(await dir()), [g.owner]: "You" };
          const lead = g.leadAgentId;
          return {
            project: { id: g.id, name: g.title }, lead, faces: [lead, ...g.helpers.filter((h) => h.kind === "agent").map((h) => h.id)], space: "", thread: { id: (g as { threadId?: string }).threadId ?? "", name: "Goal chat" },
            names, messages: await messages((g as { threadId?: string }).threadId, g.owner), held: await heldNow(), live: null, goalId: g.id,
          };
        },
      },
      "chrome.threads": {
        ...goals,
        out: (a): Thread[] => {
          const g = (a as GoalsGet).goal;
          const t = (g as { threadId?: string }).threadId;
          return t ? [{ id: t, name: "Goal chat", status: g.status === "done" ? "done" : "active", state: g.statusReason ?? g.status, faces: [g.leadAgentId], moved: "" }] : [];
        },
      },
      "chrome.capsule": {
        cap: "goals.get",
        input: gid,
        out: async (a): Promise<Capsule> => {
          const g = (a as GoalsGet).goal;
          const names = await dir();
          const lead = whoName(g.leadAgentId, names[g.leadAgentId]);
          return { project: { id: g.id, name: g.title }, lead: g.leadAgentId, leadName: lead, mode: g.status === "paused" ? "stopped" : "idle", line: g.status === "paused" ? `${lead} is paused.` : `${lead} answers.` };
        },
      },
    },
    act: {
      "chrome.agents.open": { cap: "agents.open", input: () => ({}), out: (a) => ({ open: (a as { open?: boolean } | null)?.open === true }) },
      "chrome.agents.close": { cap: "agents.close", input: () => ({}), out: (a) => ({ open: (a as { open?: boolean } | null)?.open === true }) },
      // the person's own path: Allow approves the hold's task, Don't send denies it; a card with no task, or an unknown kind, is not answered here
      "chrome.approve": {
        cap: "tasks.act",
        input: (i) => {
          const a = i as { taskId?: string; kind?: string; digest?: string };
          if (!a.taskId || !a.digest || !KINDS.has(a.kind ?? "")) throw new Error("This card cannot be answered from here yet.");
          return { taskId: a.taskId, action: "approve", digest: a.digest };
        },
        out: () => ({ ok: true }),
      },
      "chrome.hold": {
        cap: "gate.deny",
        input: (i) => {
          const a = i as { holdId?: string; taskId?: string };
          if (!a.taskId || !a.holdId) throw new Error("This card cannot be answered from here yet.");
          return { holdId: a.holdId, taskId: a.taskId, mode: "drop" };
        },
        out: () => ({ ok: true }),
      },
      "chrome.send": { cap: "chat.post", input: (i) => ({ threadId: (i as { thread: string }).thread, body: (i as { text: string }).text }), out: () => ({ ok: true }) },
    },
  };
}

export const maps: LiveMaps = createMaps();

/** What the extension emits when it holds a send, a payment, a delete or a script the page asked for (apps/chrome/src/agent/sessions.js). The same id again is the same card with more in it. */
export interface HeldEvent {
  event: "held";
  id: string;
  kind: string;
  why?: string;
  summary?: string;
  name?: string;
  card?: { requests?: unknown[] };
}
const KINDS = new Set(["send", "payment", "delete", "script"]);
const lineOf = (r: unknown): string => (typeof r === "string" ? r : r && typeof r === "object" ? String((r as Record<string, unknown>)["line"] ?? (r as Record<string, unknown>)["text"] ?? (r as Record<string, unknown>)["summary"] ?? "") : "");
/** One held event as a card. Words come from the event; nothing is invented. */
export function heldFromEvent(e: HeldEvent): Held {
  const requests = (e.card?.requests ?? []).map(lineOf).filter((l) => l !== "");
  return { id: e.id, title: e.summary ?? "A page action waits for you", rule: e.why ?? "", kind: KINDS.has(e.kind) ? (e.kind as Held["kind"]) : "send", ...(requests.length ? { requests } : {}) };
}
/** Add the card, or replace the one that has this id (a repeat is the same card updated, never a second one). Order is kept. */
export function withHeld(list: Held[], e: HeldEvent): Held[] {
  const h = heldFromEvent(e);
  return list.some((x) => x.id === h.id) ? list.map((x) => (x.id === h.id ? h : x)) : [...list, h];
}

/** computers.chrome.held: one card per held act in the person's Chrome; the same id again is the same card with more in it. */
export interface HeldCard {
  id: string;
  kind: string;
  agent?: { id: string; name: string };
  site?: string;
  why: string;
  summary: string;
  taskId?: string;
  holdId?: string;
  digest?: string;
  requests?: { method: string; host: string; path: string; other?: boolean }[];
}
export function heldFromCard(c: HeldCard): Held {
  const requests = (c.requests ?? []).map((r) => `${r.method} ${r.host}${r.path}${r.other ? " (another site)" : ""}`);
  return { id: c.id, title: c.summary, rule: c.why, kind: KINDS.has(c.kind) ? (c.kind as Held["kind"]) : "send", ...(c.taskId ? { taskId: c.taskId } : {}), ...(c.holdId ? { holdId: c.holdId } : {}), ...(c.digest ? { digest: c.digest } : {}), ...(requests.length ? { requests } : {}) };
}

/** A card goes when the extension says its hold is gone (answered, dropped, the tab closed, ran out). */
export function withoutHeld(list: Held[], id: string): Held[] {
  return list.filter((h) => h.id !== id);
}
