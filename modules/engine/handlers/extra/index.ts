// Handler table of the engine capabilities that the first engine packet left over (P-L2_13b). handlers/index.ts spreads it into the module table.
// engine.warm, engine.placement.decide and engine.pool.status wrap the logic of P-L2_04 (agent/src/pool, agent/src/placement); they live in ../place.ts.
import { threadStates } from "./thread-states.ts";
import { placementOptions, placementSet } from "../place-pref.ts";
import {
  defaultsGet,
  defaultsSet,
  policyGet,
  policySet,
  runtimeOptIn,
  subscriptionShareSet,
  usePolicyExport,
} from "./config.ts";
import { modelsCatalog, modelsList, providersList } from "./models.ts";
import { placementDecide, poolStatus, warm } from "../place.ts";
import { reviewList, reviewMark } from "./review.ts";
import { reviewerGet, reviewerSet } from "../reviewer.ts";
import {
  engineHealth,
  leaseAcquire,
  leaseHeartbeat,
  leaseRelease,
  queueList,
  queuePeek,
  routePreview,
  turnAskedBy,
} from "./threads.ts";
import { turnOfMessage } from "./reply-info.ts";
import { engineOnly, inTheChat } from "../in-the-chat.ts";
import {
  turnAppend,
  turnEnqueue,
  turnFallback,
  turnFinish,
  turnGet,
  turnRecord,
  turnRetry,
  turnStart,
  turnWait,
  turnsList,
  turnsRunning,
} from "./turns.ts";

export const extraHandlers = {
  "engine.placement.decide": inTheChat("view", placementDecide),
  "engine.placement.set": inTheChat("use", placementSet),
  "engine.placement.options": inTheChat("view", placementOptions),
  "engine.pool.status": poolStatus,
  "engine.warm": warm,
  "engine.models.list": modelsList,
  "engine.models_catalog": modelsCatalog,
  "engine.providers.list": providersList,
  "engine.defaults.get": defaultsGet,
  "engine.defaults.set": defaultsSet,
  "engine.policy.get": policyGet,
  "engine.policy.set": policySet,
  "engine.subscription_share.set": subscriptionShareSet,
  "engine.runtime.opt_in": runtimeOptIn,
  "engine.use_policy.export": usePolicyExport,
  "engine.reviewer.set": inTheChat("use", reviewerSet),
  "engine.reviewer.get": inTheChat("view", reviewerGet),
  "engine.review.list": reviewList,
  "engine.review.mark": reviewMark,
  "engine.turn.enqueue": engineOnly(turnEnqueue),
  "engine.turn.start": engineOnly(turnStart),
  "engine.turn.append": engineOnly(turnAppend),
  "engine.turn.wait": engineOnly(turnWait),
  "engine.turn.finish": engineOnly(turnFinish),
  "engine.turn.record": engineOnly(turnRecord),
  "engine.turn.fallback": engineOnly(turnFallback),
  "engine.turn.get": turnGet,
  "engine.turn.of_message": inTheChat("view", turnOfMessage),
  "engine.turns.list": inTheChat("view", turnsList),
  "engine.thread_states": threadStates,
  "engine.turns.running": turnsRunning,
  "engine.turn.retry": turnRetry,
  "engine.lease.acquire": engineOnly(leaseAcquire),
  "engine.lease.heartbeat": engineOnly(leaseHeartbeat),
  "engine.lease.release": engineOnly(leaseRelease),
  "engine.queue.list": inTheChat("view", queueList),
  "engine.queue.peek": inTheChat("view", queuePeek),
  "engine.turn.asked_by": turnAskedBy,
  "engine.route.preview": routePreview,
  "engine.health": engineHealth,
};

export { bindSandboxStopper, flagOn, readPolicy, wrappedRuntimeKey } from "./config.ts";
