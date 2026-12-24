// The rig for the page-send hold tests (request-hold*.test.ts): a real Chromium page, the hold over its debugger, a clock the test moves, and what the side panel is told.
import { createRequestHold } from "../../../../apps/chrome/src/agent/reqhold.js";
import { heldPush } from "../../../../apps/chrome/src/worker/panel.js";
import type { Kit } from "./browser-kit.ts";

export const CALL = { agent: { id: "agt_mira", name: "Mira" }, space: "spc_1" };
export const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** The page: a root-level listener posts on any click, which nothing on the control itself shows. */
export const ROOT = `<div id="b" style="padding:20px">Continue</div><script>
document.addEventListener("click", () => { window.__done = fetch("/cart", { method: "POST", body: "card=1" }).then(() => "sent", () => "failed"); });
</script>`;

/** A page, the hold over its real debugger, and a clock the test moves. `restart()` is a new worker over the same browser: no memory, the same session storage. */
export async function rig(k: Kit, html: string, over: { lifeMs?: number } = {}) {
  k.seen.length = 0;
  const page = await k.page(html);
  const session = await k.cdp(page);
  const raw = session as unknown as { on(e: string, f: (p: unknown) => void): void };
  const clock = { t: 1_000_000 };
  const holds: Array<{ id: string; kind: string; summary: string; card?: { requests: string }; onDrop?: () => void; dropped?: boolean }> = [];
  const detachers: Array<(tabId: number) => void> = [];
  const befores: Array<(tabId: number) => Promise<void>> = [];
  const ticks: string[] = [];
  /** What the side panel is told, as the worker pushes it. */
  const panel: Array<Record<string, unknown>> = [];
  const tell = (e: Record<string, unknown>) => {
    const m = heldPush(e);
    if (m) panel.push(m);
  };
  const driving = { on: true }; // an act runs while the agent drives the tab
  /** What the browser's session storage keeps: it outlives a worker. */
  const store: { v: Record<string, string[]> } = { v: {} };
  /** The browser's storage is slow: a write that never lands. */
  const stall = { on: false };
  const workers: Array<{ alive: boolean }> = [];
  const make = () => {
    const worker = { alive: true };
    workers.push(worker);
    return createRequestHold({
      cdp: {
        send: (_tab: number, method: string, params?: object) => session.send(method as never, params as never),
        raw: (_tab: number, method: string, params?: object) => session.send(method as never, params as never),
        onBeforeDetach: (h: (tabId: number) => Promise<void>) => void befores.push(h),
        onEvent(h: (tabId: number, method: string, params: unknown) => void) {
          raw.on("Fetch.requestPaused", (p) => {
            if (worker.alive) h(1, "Fetch.requestPaused", p);
          });
          return () => undefined;
        },
        onDetach: (h: (tabId: number) => void) => void detachers.push(h),
      },
      sessions: {
        hold(_call: unknown, _tab: number, what: Record<string, unknown>) {
          const id = `hld_${holds.length + 1}`;
          holds.push({ id, ...(what as { kind: string; summary: string }) });
          tell({ ...what, event: "held", id, name: "Mira" });
          return id;
        },
        update(id: string, patch: Record<string, unknown>) {
          const h = holds.find((x) => x.id === id)!;
          Object.assign(h, patch);
          tell({ ...h, event: "held", id, name: "Mira" });
        },
        dropHeld(id: string) {
          const h = holds.find((x) => x.id === id);
          if (!h) return false;
          h.dropped = true;
          h.onDrop?.();
          tell({ event: "held_gone", id, why: "dropped" });
          return true;
        },
      },
      now: () => clock.t,
      hostOf: async () => new URL(page.url()).host,
      lifeMs: over.lifeMs ?? 600_000,
      drives: () => driving.on,
      keep: {
        read: async () => JSON.parse(JSON.stringify(store.v)) as Record<string, string[]>,
        write: async (v: Record<string, string[]>) => {
          if (stall.on) return new Promise<void>(() => undefined);
          store.v = JSON.parse(JSON.stringify(v));
        },
      },
      ticker: { on: () => void ticks.push("on"), off: () => void ticks.push("off") },
      fail: (code: string, message: string) => {
        throw new Error(`${code}: ${message}`);
      },
    });
  };
  const hold = make();
  await hold.recover(); // as the extension does when its worker starts
  return {
    page,
    hold,
    holds,
    clock,
    detachers,
    ticks,
    driving,
    panel,
    tell,
    store,
    stall,
    befores,
    /** The worker dies: its memory is gone and it hears nothing more. The browser keeps whatever it paused. */
    kill: () => void workers.forEach((w) => (w.alive = false)),
    restart: make,
  };
}
