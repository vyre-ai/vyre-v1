// The page the first screen's own test opens: the real frame and the real doors.
import { createTestClock, TEST_START } from "../../clock.ts";
import type { SurfaceCtx } from "../../surface.ts";
import { doorStep } from "../door.ts";
import { mountFrame } from "../frame.ts";
import type { Env, Step } from "../types.ts";

/** What the page keeps for the test: how the person said they come in. */
export type Came = unknown;

declare global {
  interface Window { openDoor(): void; __came: unknown }
}

window.openDoor = () => {
  const clock = createTestClock(TEST_START);
  const next: Step = { key: "you", open: (c) => { window.__came = c.facts.how as Came; } };
  const env: Env = { place: "my server", needsLicense: false, ownerLink: true, call: () => null, claim: async () => undefined, saved: async () => null, save: async () => undefined } as unknown as Env;
  const ctx: SurfaceCtx = { view: "", theme: "light", data: {} as SurfaceCtx["data"], now: () => clock.now(), later: (ms, fn) => clock.later(ms, fn), onAction: () => undefined, onOpen: () => undefined };
  mountFrame(document.getElementById("app")!, ctx, env, { steps: [doorStep, next] });
};
