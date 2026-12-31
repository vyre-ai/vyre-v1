// One handler per gate capability (10). Parking, rules and reads live in hold.ts; release, deny, expire and the sweep in approve.ts.
import { holdTimeList, holdTimeSet } from "./hold-time.ts";
import type { GateCtx } from "../projections.ts";
import { inTurn } from "./same-card.ts";
import { deny, expire, release } from "./approve.ts";
import { leftAdd, leftClear, leftDone, leftList } from "./left.ts";
import { check } from "./check.ts";
import { judge } from "./judge.ts";
import { matterFree, matterSettle, matterTake } from "./matter.ts";
import { keysList, keysRelease } from "./keys.ts";
import { holdsRevise } from "./revise.ts";
import {
  allowList,
  allowRemove,
  allowSet,
  allowUsed,
  grantsAsk,
  grantsGiveBack,
  grantsGoal,
  grantsSet,
  grantsTake,
  linksKnown,
  taintMark,
  textOutside,
} from "./grants.ts";
import { linesGet, linesSet } from "./lines.ts";
import { actsList, effectiveRuleOf, holdsChat, holdsGet, holdsList, park, resultTake, rulesList, rulesSet } from "./hold.ts";

export const handlers = {
  "gate.acts.list": actsList,
  "gate.allow.list": allowList,
  "gate.allow.remove": allowRemove,
  "gate.allow.set": allowSet,
  "gate.allow.used": allowUsed,
  "gate.agent_lines.get": linesGet,
  "gate.agent_lines.set": linesSet,
  "gate.check": check,
  "gate.deny": deny,
  "gate.matter.free": matterFree,
  "gate.matter.settle": matterSettle,
  "gate.matter.take": matterTake,
  "gate.effective_rule": effectiveRuleOf,
  "gate.expire": expire,
  "gate.grants.ask": grantsAsk,
  "gate.grants.set": grantsSet,
  "gate.grants.take": grantsTake,
  "gate.grants.goal": grantsGoal,
  "gate.grants.give_back": grantsGiveBack,
  "gate.holds.chat": holdsChat,
  "gate.hold_time.list": holdTimeList,
  "gate.hold_time.set": holdTimeSet,
  "gate.holds.get": holdsGet,
  "gate.judge": judge,
  "gate.keys.list": keysList,
  "gate.keys.release": keysRelease,
  "gate.left.add": leftAdd,
  "gate.left.clear": leftClear,
  "gate.left.done": leftDone,
  "gate.left.list": leftList,
  "gate.links.known": linksKnown,
  "gate.taint.mark": taintMark,
  "gate.text.outside": textOutside,
  "gate.holds.list": holdsList,
  "gate.holds.revise": holdsRevise,
  "gate.park": (ctx: GateCtx, input: Parameters<typeof park>[1]) => inTurn(ctx, input, () => park(ctx, input)),
  "gate.result.take": resultTake,
  "gate.release": release,
  "gate.rules.list": rulesList,
  "gate.rules.set": rulesSet,
};
