// The harness page: mounts one surface by address on the sample provider. ?mod=&view=&id=&theme=&start=a,b
// Built by build.ts, which writes the surface table (every ui/src/v2/<mod>/ with an index.ts) into the entry; nothing here names a surface.
import type { TalkSocket } from "../../Composer/talk.ts";
import { keepWindowFocus } from "../window-focus.ts";
import { createCopy } from "../copy.ts";
import { replace } from "../outbox.ts";
import { TEST_START, createTestClock } from "../clock.ts";
import type { Clock } from "../clock.ts";
import type { TestClock } from "../clock.ts";
import { createPickFile } from "../pick-file.ts";
import type { PickFile } from "../pick-file.ts";
import { watchLayers } from "../layers.ts";
import { createMountSurface } from "../mount-surface.ts";
import { createRegistry } from "../registry.ts";
import type { Registry } from "../registry.ts";
import { createLiveProvider } from "../provider/live.ts";
import { createSampleProvider } from "../provider/sample.ts";
import type { DataProvider, SampleSet } from "../provider/types.ts";
import type { Surface, SurfaceAction, SurfaceCtx, SurfaceTarget } from "../surface.ts";

export interface HarnessState {
  mod: string;
  ready: boolean;
  error: string | null;
  events: { action?: SurfaceAction; open?: SurfaceTarget }[];
  surface: Surface | null;
  provider: DataProvider | null;
  names: string[];
  /** The surface's clock: ?now=<ms or ISO date> sets the start, ?clock=frozen stops it (a test advances it by hand). */
  clock: TestClock;
  /** The surface's file picker, for a test that asks without a gesture. */
  pickFile: PickFile;
  /** ?probe=pick: the answer to a pick asked at load, when no person has pressed anything (a test reads it; it must be a refusal). */
  pickProbe: string | null;
}

declare global {
  interface Window {
    __v2: HarnessState;
  }
}

/**
 * ?data=nomaps mounts a surface as it would be on a live Space that can answer nothing yet: every read null, every action refused, every stream unavailable.
 * No surface may throw there; each shows its empty state.
 */
function providerOf(sample: SampleSet, clock: Clock, nomaps: boolean): DataProvider {
  if (!nomaps) return createSampleProvider(sample, clock);
  return createLiveProvider(
    {
      call: async () => {
        throw new Error("a surface with nothing mapped asked the product for something");
      },
    },
    {},
    clock,
  );
}

function startOf(now: string | null): number {
  if (!now) return TEST_START;
  const n = /^\d+$/.test(now) ? Number(now) : Date.parse(now);
  return Number.isFinite(n) ? n : TEST_START;
}

export async function boot(registry: Registry): Promise<void> {
  const pickFile = createPickFile();
  const q = new URLSearchParams(location.search);
  const mod = q.get("mod") ?? "";
  const nomaps = q.get("data") === "nomaps";
  const waiting = q.get("waiting");
  if (waiting) replace({ key: "waiting", me: "per_harness", thread: q.get("waitingThread") ?? "", text: waiting, at: 0, from: "" });
  const theme = q.get("theme") === "dark" ? "dark" : "light";
  const state: HarnessState = {
    mod,
    ready: false,
    error: null,
    events: [],
    surface: null,
    provider: null,
    names: registry.names(),
    clock: createTestClock(startOf(q.get("now"))),
    pickFile,
    pickProbe: null,
  };
  if (q.get("clock") !== "frozen") {
    // the page's own frames drive the clock, so a stream replays and a "just now" turns into "1 min ago" while a picture waits
    let prev: number | null = null;
    const tick = (ts: number): void => {
      if (prev !== null) state.clock.advance(Math.max(0, ts - prev));
      prev = ts;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  window.__v2 = state;
  document.documentElement.style.height = "100%";
  document.body.style.cssText = "margin:0;height:100%";
  const host = document.createElement("div");
  host.className = "v2";
  host.dataset["theme"] = theme;
  host.style.cssText = "position:absolute;inset:0;overflow:hidden";
  document.body.appendChild(host);
  keepWindowFocus(); // as the app does
  const fail = (m: string): void => {
    state.error = m;
    state.ready = true;
    host.textContent = m;
  };
  window.addEventListener("error", (e) => {
    state.error ??= String(e.message);
  });
  if (q.get("probe") === "pick")
    state.pickProbe = await pickFile({}).then(
      () => "opened",
      (e: Error) => e.message,
    );
  if (!mod) return fail(`pass ?mod=<name>. Surfaces: ${state.names.join(", ") || "none"}`);
  if (!registry.has(mod)) return fail(`no surface named ${mod}. Surfaces: ${state.names.join(", ") || "none"}`);
  try {
    const r = await registry.resolve(mod);
    const provider = providerOf(r.sample, state.clock, nomaps);
    state.provider = provider;
    const ctx: SurfaceCtx = {
      view: q.get("view") ?? "",
      theme,
      data: provider,
      now: () => state.clock.now(),
      later: (ms, fn) => state.clock.later(ms, fn),
      pickFile,
      copy: createCopy(),
      mountSurface: createMountSurface({
        registry,
        clock: state.clock,
        providerFor: (res, c) => providerOf(res.sample, c, nomaps),
        allowStart: true,
        pickFile,
        copy: createCopy(),
      }),
      askAgent: (text) => void state.events.push({ action: { type: "asked", text } }),
      // as in the app, so the microphone stands in the message box; no sample has a voice key, so nothing is ever opened
      speechSocket: (url, protocols) => new WebSocket(url, protocols) as unknown as TalkSocket,
      onAction: (action) => void state.events.push({ action }),
      onOpen: (open) => void state.events.push({ open }),
    };
    const id = q.get("id");
    if (id) ctx.id = id;
    const start = q.get("start");
    if (start) ctx.start = start.split(",").filter(Boolean);
    watchLayers(host.ownerDocument);
    state.surface = r.module.mount(host, ctx);
    // two frames and a turn for the surface's first draw and its watched queries
    await new Promise((x) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(x))));
    state.ready = true;
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
}

export { createRegistry };
