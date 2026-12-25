// The page without an app around it: the harness and its pictures. It opens at the step named by `view` and says so when an account is asked for, because there is nothing to make one on.
import { createCopy } from "../copy.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Env, Saved } from "./types.ts";

const BEFORE = ["", "door", "you", "key"];

export function bare(ctx: SurfaceCtx): Env {
  const nobody = (): Promise<never> => Promise.reject(new Error("There is no Vyre here to make an account on."));
  let kept: unknown = ctx.view ? { at: ctx.view, facts: { how: "new", name: "" } } : null;
  return {
    place: "my server",
    needsLicense: true,
    call: () => (BEFORE.includes(ctx.view) ? null : (cap, input) => ctx.data.act(cap, input)),
    saved: () => Promise.resolve(kept),
    save: (s: Saved) => {
      kept = s;
      return Promise.resolve();
    },
    newRecoveryCode: () => "AAAA-BBBB-CCCC-DDDD",
    claim: nobody,
    signIn: nobody,
    savePhoto: nobody,
    copy: ctx.copy ?? createCopy(),
  };
}
