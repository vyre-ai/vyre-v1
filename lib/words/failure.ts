// A failed turn in plain words, for every place that says why an agent did not answer: the chat's failure line (apps/app conversation/status.ts reads `what` from here) and a goal's check-in that did not run
// (modules/goals). One sentence per cause, so a chat turn and a goal's check-in say the same thing for the same cause. The code itself never goes into a sentence; callers keep it in the row's data for an admin.
//
// `cause` says who can fix it, which decides what a wake-up does next:
//   person     only the person can fix it (the Vault is locked, a sign-in is missing): wait, and go on when it clears
//   limit      the AI account is at its usage limit: wait for the reset time
//   transient  a passing trouble (the server restarted, the provider did not answer): try again, a few times, with a longer wait each time
//   other      anything Vyre has no words for: tried again like a passing trouble, then said plainly
export type Cause = "person" | "limit" | "transient" | "other";
export interface Why {
  cause: Cause;
  /** what happened, a sentence that starts with a capital and ends with a full stop */
  what: string;
  /** the one thing that fixes it, a sentence; empty when nothing the person does fixes it */
  fix: string;
  /** a few words for a row that has no room for a sentence: "Vault locked" */
  short: string;
}

const W = (cause: Cause, what: string, fix = "", short = "Check-ins paused"): Why => ({ cause, what, fix, short });
/** A step the budget of a goal refused: the work waits and goes on when the budget is raised. The Space's own limit is another reason and ends the turn. */
export const GOAL_BUDGET = "engine.goal_budget";
/** The goal's budget has room for this step, but steps that run now hold it: the work waits a few seconds for its turn, and nobody is asked for money. It starts with GOAL_BUDGET, so a search for both finds both. */
export const GOAL_BUDGET_BUSY = "engine.goal_budget_busy";
/** A limit of the Space, a person or an agent is used up: the turn ends and says so. */
export const SPEND_LIMIT = "engine.spend_limit";
/** Somebody paused all AI in the Space: the work waits and goes on when the pause is lifted. */
export const AI_PAUSED = "engine.ai_paused";
const SIGN_IN = "Sign in to it again in Settings, under AI accounts.";
export const FAILURE_WORDS: Readonly<Record<string, Why>> = {
  "engine.vault_locked": W(
    "person",
    "Your Vault key is not on this server.",
    "Open Vyre on your computer and unlock your Vault.",
    "Vault locked",
  ),
  "engine.key_held": W(
    "person",
    "Waiting for your OK to use the Space's AI key.",
    "Approve it in Needs you, and this answer goes on.",
    "Waiting for your OK",
  ),
  "engine.signin_missing": W("person", "Your sign-in for this AI is missing.", SIGN_IN, "AI sign-in missing"),
  "engine.signin_unopenable": W(
    "person",
    "Your AI sign-in can't be opened on this device.",
    "Sign in to it again to replace it.",
    "AI sign-in needs redoing",
  ),
  "provider.auth_failed": W("person", "Your AI account needs you to sign in again.", SIGN_IN, "AI sign-in needed"),
  "engine.no_account": W(
    "person",
    "Connect your AI to get replies.",
    "Connect an AI account in Settings.",
    "No AI account",
  ),
  "engine.account_unavailable": W(
    "person",
    "Your AI account could not be reached just now.",
    "Check your AI account in Settings.",
    "AI account unreachable",
  ),
  "engine.no_model": W(
    "person",
    "No model is set for this chat.",
    "Pick a model for the agent in its settings.",
    "No model set",
  ),
  "engine.no_model_works": W(
    "person",
    "None of your AI accounts can answer right now.",
    "Check your AI accounts in Settings.",
    "No AI account works",
  ),
  "engine.model_unavailable": W("other", "That model cannot run here.", "Choose another model.", "Model not available"),
  [SPEND_LIMIT]: W(
    "limit",
    "A spending limit is used up.",
    "Raise it in Needs you, or wait for the limit to start again.",
    "Spending limit reached",
  ),
  "engine.license": W(
    "person",
    "Your Vyre license has ended, so agents are paused.",
    "Renew it in Settings, under General.",
    "License ended",
  ),
  "engine.no_license": W(
    "person",
    "This Space has no Vyre license yet, so agents are paused.",
    "Enter a license code in Settings, under General.",
    "No license yet",
  ),
  "engine.license_unreadable": W(
    "person",
    "Vyre could not read its license.",
    "Open Settings, under General.",
    "License unreadable",
  ),
  "provider.rate_limited": W(
    "limit",
    "Your AI account reached its usage limit.",
    "Wait for it to reset, or let the agent use another AI account.",
    "AI plan at its limit",
  ),
  [GOAL_BUDGET]: W(
    "person",
    "A goal's budget is used up.",
    "Raise the goal's budget, or ask its owner to.",
    "Budget used up",
  ),
  [AI_PAUSED]: W("person", "AI is paused in this Space.", "An admin can resume it in the Console, under Spend and limits.", "AI paused"),
  [GOAL_BUDGET_BUSY]: W("transient", "Other work is using the goal's budget right now.", "", "Waits for other work"),
  paid_fallback: W(
    "limit",
    "This account is out for now, and a paid key needs your OK.",
    "A paid key could answer. It is in your Tasks for you to say yes.",
    "Waiting for your OK",
  ),
  host_lost: W("transient", "The server stopped while this was running.", "", "The server kept failing"),
  host_restarted: W("transient", "The server stopped while this was running.", "", "The server kept failing"),
  host_resumed: W("transient", "The server stopped for a moment. It carried on from its last finished step."),
  "provider.unavailable": W("transient", "Your AI provider is busy or down just now."),
  "provider.overloaded": W("transient", "Your AI provider is busy just now."),
  "provider.network": W("transient", "Your AI provider could not be reached."),
  turn_timeout: W("transient", "That took too long, so it was stopped."),
  "engine.timeout": W("transient", "The engine did not answer in time."),
  "engine.no_first_token": W("transient", "Your AI didn't answer in time."),
  "provider.context_too_long": W(
    "other",
    "This chat is too long for the model.",
    "Ask the agent to compact the goal chat.",
  ),
  "validation.not_found": W("other", "Something it works on is not there any more."),
  "run.hand_in_refused": W(
    "other",
    "The agent used something that not everyone who can open its work may see. Let them open it, or leave it out of the job.",
  ),
  agent_paused: W("other", "This agent is paused, so it did not answer.", "Resume the agent from its page."),
  agent_owner_left: W(
    "other",
    "This agent is paused, the person it belonged to has left.",
    "Give the goal another lead agent.",
  ),
  agent_gone: W("other", "This agent is no longer available to you.", "Give the goal another lead agent."),
};

/** The words for a failed turn's code: its own, else its family's, else a plain line that still says what happened. */
export function failureWhy(code: string | undefined): Why {
  if (!code) return W("other", "It ended without writing a check-in.");
  // the engine says "no_account" for what a chat calls "engine.no_account"
  const known = FAILURE_WORDS[code] ?? FAILURE_WORDS[`engine.${code}`];
  if (known) return known;
  if (code.startsWith("provider.")) return W("transient", "Your AI provider could not answer this one.");
  if (code.startsWith("permission.")) return W("other", "Something it needs is gone, or it is not allowed to use it.");
  return W("other", "Something went wrong that Vyre has no words for yet.");
}

/** The sentence's first letter in lower case, for a clause that follows a colon or "because". */
export const lower = (s: string): string => (s === "" ? s : s[0]!.toLowerCase() + s.slice(1));

/** The reason a turn failed, as a clause that follows "because" or a colon, with no full stop. */
export function failureClause(code: string | undefined): string {
  return lower(failureWhy(code).what).replace(/\.$/, "");
}

/** Why a saved key did not go to a site, and what to do about it. One place writes this line, so a notice can know it again. */
export const keyHostLine = (handle: string, host: string): string =>
  `${handle} is not allowed to go to ${host}. Allow it on the key's page, or change this step.`;
const KEY_HOST_LINE = /^(?:#[\w.-]+|This key) is not allowed to go to [\w.:[\]-]+\. Allow it on the key's page, or change this step\.$/;

/**
 * The key line, when that is why a run failed. Only for the refusal Vyre itself makes, and only when it is the whole text: a website or a Stop step can put the same sentence into its own
 * failure, and the owner would be asked to let a key go there.
 */
export const keyHostLineIn = (code: unknown, message: unknown): string | undefined =>
  code === "permission.no_grant" && typeof message === "string" && KEY_HOST_LINE.test(message) ? message : undefined;

/** The same for a failed run: what Vyre refused to do is already said in its own words, which no code can stand for. */
export function runFailureClause(code: string | undefined, message: string | undefined): string {
  return code === "validation.precondition_failed" && message ? message.replace(/\.$/, "") : failureClause(code);
}
