import { stepsKeep } from "../keep-on.ts";
import { jobSteps } from "../job-steps.ts";
import { myModelGet, myModelSet } from "./my-model.ts";
import { liveTurns } from "./bridge.ts";
import { helpersChangeModel, helpersStatus, helpersStopAll } from "./helpers.ts";
import { helperModels } from "./helper-models.ts";
import { crewStatus } from "./crew-status.ts";
import { roundGet } from "./round.ts";
import { rewind, rewindPoints } from "./rewind.ts";
import { now as engineNow, runningHere } from "./now.ts";
// Handler table of the engine module for the capabilities this module implements so far. The rest of engine.* is served by the generated stubs
// until the packets that own them land (the turn worker's engine.turn.*, the pool P-L2_04, models, policy and review).
import { complete } from "./complete.ts";
import { compact } from "./compact.ts";
import { accountProbe, accountResolve, accountsList } from "./accounts.ts";
import {
  incidentAssign,
  incidentGet,
  incidentNote,
  incidentOpen,
  incidentResolve,
  incidentsList,
  dropQueued,
  interrupt,
  lastPickGet,
  moveToBackground,
  setMode,
  setModel,
  stop,
  stopAll,
  pause,
  resumePaused,
  subagentStop,
  switchEngine,
} from "./control.ts";
import { extraHandlers } from "./extra/index.ts";
import { choosesLead, inTheChat, inTheChatOrInside, inTheJobsChat } from "./in-the-chat.ts";
import { mcpCall, mcpRead, mcpTools, mcpOauthComplete, mcpOauthStart, mcpOauthStatus } from "./mcp.ts";
import { stepTurn } from "../step-turn.ts";
import { usageGet } from "./usage.ts";
import { selfAi } from "./self-ai.ts";
import {
  list as crewList,
  merge as crewMerge,
  message as crewMessage,
  push as crewPush,
  repoGet as crewRepoGet,
  chatRepoGet as crewChatRepo,
  repoSet as crewRepoSet,
  start as crewStart,
  stop as crewStop,
  wait as crewWait,
  workspace as crewWorkspace,
} from "./crew.ts";
import { checkpointGet, checkpointSet } from "./checkpoint.ts";
import { byProject, bySpace, recordToolCost } from "./cost.ts";
import { spendAskRaiseCap, spendChargeCap, spendLimitCap, spendUsedCap } from "./budget.ts";
import { pauseAll, raiseLimit, recordUsage, resumeAll, setLimits, spendGet, usageQuery } from "./spend.ts";
import { agentGate } from "./spend-gate.ts";
import { limitsOf } from "./spend-scopes.ts";
import { timeConvert } from "./time-convert.ts";
import { workView } from "./work-view.ts";
import { hello } from "./hello.ts";
import { chatsSize } from "./chat-size.ts";
import { swarmClaim, swarmGet, swarmStart, swarmStopCall, withSwarms } from "./swarm.ts";

export const handlers = {
  "engine.hello": hello,
  "engine.chats.size": chatsSize,
  "engine.accounts.list": accountsList,
  "engine.complete": complete,
  "engine.step_turn": stepTurn as never,
  "engine.account.resolve": accountResolve,
  "engine.probe_account": accountProbe,
  "engine.interrupt": inTheChat("use", interrupt),
  "engine.move_to_background": inTheChat("use", moveToBackground),
  "engine.drop_queued": inTheChat("use", dropQueued),
  "engine.stop": inTheChatOrInside(stop),
  "engine.pause": pause,
  "engine.subagent.stop": subagentStop,
  "engine.resume_paused": resumePaused,
  "engine.stop_all": inTheChatOrInside(withSwarms(stopAll)),
  "engine.swarm.start": inTheChat("use", swarmStart),
  "engine.swarm.stop": swarmStopCall,
  "engine.swarm.get": inTheChat("view", swarmGet),
  "engine.swarm.claim": swarmClaim,
  "engine.live_turns": liveTurns,
  "engine.helpers.status": inTheChat("view", helpersStatus),
  "engine.crew.status": inTheChat("view", crewStatus),
  "engine.work.view": workView,
  "engine.round.get": inTheChat("view", roundGet),
  "engine.rewind.points": inTheChat("view", rewindPoints),
  "engine.rewind.to": inTheChat("use", rewind),
  "engine.helper_models": helperModels,
  "engine.helpers.stop_all": inTheChat("use", withSwarms(helpersStopAll)),
  "engine.helpers.change_model": inTheChat("use", helpersChangeModel),
  "engine.now": engineNow,
  "engine.running_here": runningHere,
  "engine.set_mode": choosesLead(setMode),
  "engine.last_pick.get": lastPickGet,
  "engine.my_model.get": myModelGet,
  "engine.my_model.set": myModelSet,
  "engine.set_model": inTheChat("use", setModel),
  "engine.switch": inTheChat("use", switchEngine),
  "engine.compact": inTheChat("use", compact) as never,
  "engine.incidents.list": incidentsList,
  "engine.incident.get": incidentGet,
  "engine.incident.open": incidentOpen,
  "engine.incident.assign": incidentAssign,
  "engine.incident.resolve": incidentResolve,
  "engine.incident.note": incidentNote,
  "engine.spend.get": spendGet,
  "engine.checkpoint.get": checkpointGet,
  "engine.checkpoint.set": checkpointSet,
  "engine.spend.caps.set": setLimits,
  "engine.spend.pause_all": pauseAll,
  "engine.spend.resume_all": resumeAll,
  "engine.spend.raise": raiseLimit,
  "engine.usage.query": usageQuery,
  "engine.spend.by_project": byProject,
  "engine.spend.by_space": bySpace,
  "engine.spend.used": spendUsedCap,
  "engine.spend.limit": spendLimitCap,
  "engine.spend.charge": spendChargeCap,
  "engine.spend.ask_raise": spendAskRaiseCap,
  "engine.spend.agent_gate": agentGate,
  "engine.spend.limits_of": limitsOf,
  "engine.spend.record_tool": recordToolCost,
  "engine.usage.get": inTheChat("view", usageGet) as never,
  "engine.my_ai": selfAi as never,
  "engine.time_convert": timeConvert as never,
  "engine.turn.record_usage": recordUsage,
  "engine.crew.repo.set": crewRepoSet,
  "engine.crew.repo.get": crewRepoGet,
  "engine.crew.chat_repo": inTheChat("view", crewChatRepo),
  "engine.crew.start": inTheChat("use", crewStart),
  "engine.crew.list": inTheChat("view", crewList),
  "engine.crew.workspace": inTheChat("view", crewWorkspace),
  "engine.crew.wait": inTheChat("use", crewWait),
  "engine.steps.keep": inTheChat("use", stepsKeep),
  "engine.jobs.read": inTheChat("use", jobSteps),
  "engine.crew.message": inTheJobsChat(crewMessage),
  "engine.crew.stop": inTheJobsChat(crewStop),
  "engine.crew.merge": inTheJobsChat(crewMerge),
  "engine.crew.push": inTheJobsChat(crewPush),
  "engine.mcp.tools": mcpTools,
  "engine.mcp.read": mcpRead,
  "engine.mcp.call": mcpCall,
  "engine.mcp.oauth_start": mcpOauthStart,
  "engine.mcp.oauth_complete": mcpOauthComplete,
  "engine.mcp.oauth_status": mcpOauthStatus,
  ...extraHandlers,
};

export { incidentOpen, openIncident } from "./control.ts";
export { isPaused } from "./spend.ts";
