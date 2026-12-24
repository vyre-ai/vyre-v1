import { eraseTables, eraseWhere, tryAll, tryRun } from "../../lib/erase-agent.ts";
import type { EraseCtx, EraseIn, Footprint } from "../../lib/erase-agent.ts";
// Hooks module (lane l-hooks): one layer for the hooks of every model. Handlers, and the consumer that links a helper thread to the chat that started it so a run's hooks reach its helpers.
import {
  allowAlways,
  allowKeep,
  allowOnce,
  allowRemove,
  askAdmin,
  deny,
  fire,
  list,
  pause,
  policyGet,
  policySet,
  remove,
  runsLatest,
  runsList,
  set,
} from "./handlers/index.ts";
import { link } from "./projections.ts";
import type { HooksCtx } from "./projections.ts";
import { bindHooks } from "./seams.ts";

export const handlers = {
  "hooks.allow_once": allowOnce,
  "hooks.allow_always": allowAlways,
  "hooks.allow_keep": allowKeep,
  "hooks.allow_remove": allowRemove,
  "hooks.deny": deny,
  "hooks.ask_admin": askAdmin,
  "hooks.fire": fire,
  "hooks.list": list,
  "hooks.pause": pause,
  "hooks.policy.get": policyGet,
  "hooks.policy.set": policySet,
  "hooks.remove": remove,
  "hooks.runs.latest": runsLatest,
  "hooks.runs.list": runsList,
  "hooks.set": set,
};
export { bindHooks };

type Ev = { payload?: { helperThreadId?: string; parentThreadId?: string } };
export const consumers = {
  /** A helper started under a chat: its turns see the run hooks of the chat that started it. */
  "hooks.helpers": {
    on: ["helper.started"],
    run: (ctx: HooksCtx, event: Ev): string[] => {
      const p = event.payload;
      if (p?.helperThreadId && p.parentThreadId) link(ctx, p.helperThreadId, p.parentThreadId);
      return [];
    },
  },
};

/** Delete an agent for good (F77): what this module holds of it is cleared when the agents module asks (lib/erase-agent.ts). */
export const hostCalls = {
  "hooks.erase_agent": eraseTables([
    ["hooks_hook", "agent_id"],
    ["hooks_run", "agent_id"],
    ["hooks_stop", "agent_id"],
  ]),
};
