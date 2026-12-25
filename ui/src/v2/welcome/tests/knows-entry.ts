// The page the "Here is what I understood" step is tested on: the real frame and the real step, with a stand-in server and chats that are in when the test says so.
import { TEST_START, createTestClock } from "../../clock.ts";
import type { SurfaceAction, SurfaceCtx } from "../../surface.ts";
import { mountFrame } from "../frame.ts";
import { chatsStep } from "../chats.ts";
import { knowsStep } from "../knows.ts";
import type { Env, Facts, Saved } from "../types.ts";

export interface KnowsOpts { at?: "chats" | "knows"; chats?: boolean; slowMemory?: boolean; facts?: Partial<Facts>; learned?: unknown; titles?: string[]; held?: boolean; waits?: boolean; came?: { brought: number; failed: number }; memory?: { factId: string; text: string }[]; placeFails?: number; theme?: "light" | "dark"; refuse?: { cap: string; code: string; reason?: string; nth?: number; lost?: boolean }[] }
export interface KnowsPage { asked: { cap: string; input: unknown }[]; actions: SurfaceAction[]; saves: Saved[]; memory: { factId: string; text: string }[]; chatsIn(): void; answer(): void; memoryIn(): void; tick(ms: number): void }
declare global {
  interface Window { startKnows(o: KnowsOpts): void; __k: KnowsPage }
}

window.startKnows = (o) => {
  const clock = createTestClock(TEST_START), refuse = (o.refuse ?? []).map((r) => ({ ...r, nth: r.nth ?? 1 }));
  let placeFails = o.placeFails ?? 0;
  let chatsIn = (): void => undefined, answer = (): void => undefined, memoryIn = (): void => undefined;
  const w: KnowsPage = { asked: [], actions: [], saves: [], memory: [...(o.memory ?? [])], chatsIn: () => chatsIn(), answer: () => answer(), memoryIn: () => memoryIn(), tick: (ms) => void clock.advance(ms) };
  window.__k = w;
  const env: Env = {
    place: "my server",
    needsLicense: false,
    ...(o.chats ? { chats: { now: () => 1, discover: () => Promise.resolve([{ provider: "codex", updatedAt: 1, title: "x" }]), preview: () => Promise.resolve({ messages: [] }) } } : {}),
    call: () => async (cap, input) => {
      w.asked.push({ cap, input });
      const i = refuse.findIndex((r) => r.cap === cap && --r.nth === 0);
      const no = i >= 0 ? refuse.splice(i, 1)[0]! : null;
      if (cap === "memory.profile.add" && (!no || no.lost) && !w.memory.some((f) => f.text === (input as { text: string }).text)) w.memory.push({ factId: `f${w.memory.length}-${w.asked.length}`, text: (input as { text: string }).text }); // lost: it was saved, only the answer never came
      if (no) throw Object.assign(new Error("no"), { code: no.code, details: { reason: no.reason } });
      if (cap === "memory.profile.get" && o.slowMemory) await new Promise<void>((r) => (memoryIn = r));
      if (cap === "memory.profile.get") return { public: [], private: w.memory };
      if (cap === "memory.forget") w.memory = w.memory.filter((f) => !(input as { factIds: string[] }).factIds.includes(f.factId));
      if (cap === "sessions.list") return { sessions: (o.titles ?? []).map((title) => ({ title })) };
      if (cap !== "sessions.learn") return {};
      if (o.held) await new Promise<void>((r) => (answer = r));
      return o.learned;
    },
    saved: () => Promise.resolve({ at: o.at ?? "knows", facts: { how: "new", name: "Maya", awake: true, agent: { id: "a1", name: "Sage", face: "f.dome.sky.sprout" }, ...o.facts } }),
    save: (s) => (s.facts.saving && placeFails-- > 0 ? Promise.reject(new Error("no")) : Promise.resolve(void w.saves.push(s))),
    newRecoveryCode: () => "",
    claim: () => Promise.resolve(),
    signIn: () => Promise.resolve(),
    savePhoto: () => Promise.resolve(),
    copy: () => Promise.resolve(),
  };
  const ctx: SurfaceCtx = { view: "", theme: o.theme ?? "light", data: {} as SurfaceCtx["data"], now: () => clock.now(), later: (ms, fn) => clock.later(ms, fn), onAction: (a) => void w.actions.push(a), onOpen: () => undefined };
  const wait = (o.waits ? new Promise<void>((r) => (chatsIn = r)) : Promise.resolve()).then(() => o.came);
  mountFrame(document.getElementById("app")!, ctx, env, { steps: [chatsStep, knowsStep(() => wait)] });
};
