// The page the face step is tested on: the real frame and the real step, with a stand-in server that answers what the test says.
import { TEST_START, createTestClock } from "../../clock.ts";
import type { SurfaceAction, SurfaceCtx } from "../../surface.ts";
import { face } from "../face.ts";
import { mountFrame } from "../frame.ts";
import type { Env, Facts, Saved } from "../types.ts";

export interface FaceOpts { facts?: Partial<Facts>; mine?: string; has?: { name: string; face: string }; refuse?: { cap: string; code: string; message: string }[] }
export interface FacePage { asked: { cap: string; input: Record<string, unknown> }[]; actions: SurfaceAction[]; saves: Saved[] }
declare global {
  interface Window { startFace(o: FaceOpts): void; __f: FacePage }
}

window.startFace = (o) => {
  const clock = createTestClock(TEST_START), refuse = [...(o.refuse ?? [])];
  const w: FacePage = { asked: [], actions: [], saves: [] };
  window.__f = w;
  const answers: Record<string, unknown> = {
    "identity.whoami": { principal: { kind: "person", id: "usr_maya" } },
    "agents.assistant_of": o.mine ? { agentId: o.mine } : {},
    "agents.get": { agent: { agentId: o.mine, ...o.has } },
    "agents.create": { agent: { agentId: "agt_new" } },
    "agents.update": { agent: { agentId: o.mine ?? o.facts?.agent?.id } },
    "agents.set_chief": {},
  };
  const env: Env = {
    place: "my server",
    needsLicense: false,
    call: () => (cap, input) => {
      w.asked.push({ cap, input: input as Record<string, unknown> });
      if (refuse[0]?.cap === cap) {
        const no = refuse.shift()!;
        return Promise.reject(Object.assign(new Error(no.message), { code: no.code }));
      }
      return Promise.resolve(answers[cap]);
    },
    saved: () => Promise.resolve({ at: "face", facts: { how: "new", name: "Maya", ...o.facts } }),
    save: (s) => Promise.resolve(void w.saves.push(s)),
    newRecoveryCode: () => "",
    claim: () => Promise.resolve(),
    signIn: () => Promise.resolve(),
    savePhoto: () => Promise.resolve(),
    copy: () => Promise.resolve(),
  };
  const ctx: SurfaceCtx = { view: "", theme: "light", data: {} as SurfaceCtx["data"], now: () => clock.now(), later: (ms, fn) => clock.later(ms, fn), onAction: (a) => void w.actions.push(a), onOpen: () => undefined };
  mountFrame(document.getElementById("app")!, ctx, env, { steps: [face] });
};
