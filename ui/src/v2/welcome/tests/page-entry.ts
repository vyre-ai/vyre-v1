// The page the frame's own test opens: the real frame with stand-in steps, a stand-in app and the test clock.
import { TEST_START, createTestClock } from "../../clock.ts";
import type { SurfaceAction, SurfaceCtx } from "../../surface.ts";
import { mountFrame } from "../frame.ts";
import type { Env, Facts, Saved, Step, StepCtx, StepKey } from "../types.ts";

const KEYS: readonly StepKey[] = ["door", "you", "key", "license", "face", "ai", "chats", "knows"];
const LEARNS: Partial<Record<StepKey, Partial<Facts>>> = {
  you: { name: "Maya" },
  face: { agent: { id: "a1", name: "Sage", face: "f.dome.sky.sprout" } },
  ai: { awake: true },
  chats: { apps: ["Codex"] },
};

export interface Opts { saved?: Saved | null; claimed?: boolean; breaks?: StepKey; savedFails?: number; saveHangs?: boolean; savedHeld?: boolean; chats?: boolean }
export interface Page { opened: StepKey[]; actions: SurfaceAction[]; saves: Saved[]; ctx: Partial<Record<StepKey, StepCtx>>; aborted: StepKey[]; asked: number; answer(): void; tick(ms: number): void; stop(): void }

declare global {
  interface Window { start(o: Opts): void; __w: Page }
}

window.start = (o) => {
  const clock = createTestClock(TEST_START);
  let claimed = o.claimed ?? false, savedFails = o.savedFails ?? 0, breaks = o.breaks;
  let release = (): void => undefined;
  const w: Page = { opened: [], actions: [], saves: [], ctx: {}, aborted: [], asked: 0, answer: () => release(), tick: (ms) => void clock.advance(ms), stop: () => surface.unmount() };
  window.__w = w;
  const env: Env = {
    place: "my server",
    needsLicense: true,
    call: () => (claimed ? () => Promise.resolve(null) : null),
    saved: async () => {
      w.asked++;
      if (savedFails-- > 0) throw new Error("no answer");
      if (o.savedHeld) await new Promise<void>((r) => (release = r));
      return o.saved ?? null;
    },
    save: (s) => (w.saves.push(s), o.saveHangs ? new Promise<void>(() => undefined) : Promise.resolve()),
    newRecoveryCode: () => "code",
    claim: () => Promise.resolve(void (claimed = true)),
    signIn: () => Promise.resolve(void (claimed = true)),
    savePhoto: () => Promise.resolve(),
    copy: () => Promise.resolve(),
    ...(o.chats === false ? {} : { chats: {} }),
  };
  const step = (key: StepKey): Step => ({
    key,
    open(c) {
      if (breaks === key) {
        breaks = undefined;
        throw new Error("broken");
      }
      w.opened.push(key);
      w.ctx[key] = c;
      c.signal.addEventListener("abort", () => w.aborted.push(key));
      c.head(`${key} <b>`, "soft");
      c.under.innerHTML = `<div class="act"><button type="button" class="go">${key} done</button><button type="button" class="lk" data-later>Later</button>${c.canBack ? '<button type="button" class="lk" data-back>Back</button>' : ""}</div>`; // standard-ok: fixed words of a test page
      const on = (sel: string, fn: () => void): void => c.under.querySelector(sel)?.addEventListener("click", fn, { signal: c.signal });
      on(".go", () => void (key === "key" ? env.claim({ name: "", username: "", password: "", recoveryCode: "" }) : Promise.resolve()).then(() => c.done(LEARNS[key])));
      on("[data-later]", () => c.later());
      on("[data-back]", () => c.back());
    },
  });
  const el = document.getElementById("app")!;
  const ctx: SurfaceCtx = { view: "", theme: "light", data: {} as SurfaceCtx["data"], now: () => clock.now(), later: (ms, fn) => clock.later(ms, fn), onAction: (a) => void w.actions.push(a), onOpen: () => undefined };
  const surface = mountFrame(el, ctx, env, { steps: KEYS.map(step) });
};
