// What a person can do about a failed answer (ticket 729). Asking again fails the same way for many reasons, so those name the step that gets past them.

import { ERROR_CODES, NEXT_LABEL } from "../../../../packages/contracts/src/errors.ts";
import type { NextStep } from "../../../../packages/contracts/src/types.ts";
import { RAISE_IT } from "../spend-line.ts";

type Step = [NextStep["kind"], string];
const connect: Step = ["open_settings", "Connect your AI"];
const check: Step = ["open_settings", "Check your AI account"];
const apiKey: Step = ["open_settings", "Use an API key"];
const signIn: Step = ["reconnect", "Sign in again"];
const otherAi: Step = ["open_settings", "Pick another AI"];
const model: Step = ["edit_input", "Choose a model"];
const license: Step = ["contact_admin", "Ask an admin to check the license"];
const onServer: Step = ["try_another_way", "Run it on the server instead"];
const folder: Step = ["edit_input", "Pick the folder again"];
const askAgent: Step = ["try_another_way", "Ask the agent yourself"];
const otherAgent: Step = ["try_another_way", "Ask another agent"];

const STEPS: Record<string, Step> = {
  no_account: connect,
  "engine.no_account": connect,
  account_unavailable: check,
  "engine.account_unavailable": check,
  "engine.no_model_works": check,
  "provider.bad_address": check,
  "engine.account_unsupported": apiKey,
  "sandbox.unavailable": apiKey,
  "sandbox.wsl_off": ["open_settings", "Turn on WSL or use an API key"],
  "engine.cli_missing": ["open_settings", "Install it or pick another AI"],
  "engine.cli_unusable": ["reconnect", "Sign in or pick another AI"],
  "engine.cli_failed": ["reconnect", "Sign in to the account again"],
  "engine.signin_missing": signIn,
  "engine.signin_unopenable": signIn,
  signin_missing: signIn,
  signin_unopenable: signIn,
  "provider.auth_failed": signIn,
  "auth.expired": signIn,
  "engine.folder_model": otherAi,
  "engine.unknown_driver": otherAi,
  "permission.no_grant": ["open_settings", "Choose another account"],
  "engine.no_model": model,
  "engine.policy_model": model,
  "engine.model_unavailable": model,
  "engine.window_too_small": model,
  "engine.license": license,
  "engine.no_license": license,
  "engine.license_unreadable": license,
  "engine.server_off": ["wait", "Send it when your server is on"],
  "engine.device_off": onServer,
  "engine.device_gone": onServer,
  "engine.shared_agent": ["try_another_way", "Ask your own Assistant"],
  "engine.folder_theirs": ["try_another_way", "Ask the folder's owner to run it"],
  "engine.folder_gone": folder,
  "engine.folder_missing": folder,
  "engine.folder_removed": ["edit_input", "Add the folder again"],
  "engine.folder_unopened": ["edit_input", "Put the folder back"],
  "engine.vault_locked": ["wait", "Open Vyre on a device, then send it"],
  "engine.vault_unreadable": ["open_settings", "Open the Vault"],
  "engine.key_held": ["ask_access", "Approve it in Needs you"],
  paid_fallback: ["ask_access", "Say yes in your Tasks"],
  "engine.spend_limit": ["wait", "Wait until the limit starts again"],
  "engine.ai_paused": ["contact_admin", "Ask an admin to resume AI"],
  "engine.compact_unsupported": ["try_another_way", "Start a new chat"],
  "engine.nothing_to_compact": ["edit_input", "Send a message first"],
  "provider.filtered": ["edit_input", "Change what you sent"],
  "provider.context_too_long": ["edit_input", "Compact the chat"],
  "provider.rate_limited": ["wait", "Wait, or use another account"],
  "validation.not_found": ["edit_input", "Say what to use instead"],
  "run.hand_in_refused": ["edit_input", "Change what you asked"],
  "engine.folder_off": ["wait", "Turn that computer on and open Vyre"],
  "engine.link_insecure": ["contact_admin", "Ask an admin to set up https"],
  "engine.step_limit": ["edit_input", "Ask for a smaller part"],
  "engine.goal_budget": ["open_settings", "Raise the goal's budget"],
  "engine.budget": ["contact_admin", "Ask an admin to raise the budget"],
  agent_paused: ["try_another_way", "Resume it from its page"],
  host_resumed: ["wait", "Read the new reply below"],
  asker_out: askAgent,
  no_asker: askAgent,
  agent_owner_left: otherAgent,
  agent_gone: otherAgent,
};

/** The next steps of a failed turn: the step named for its code, else the catalogue's, else asking again (an engine's own code is in neither). */
export function stepsFor(code: string | undefined, message = ""): Array<{ kind: NextStep["kind"]; label: string }> {
  // only the person who still has the question can raise the limit there: after a Stop, or when somebody else was asked, nothing waits for them
  if (code === "engine.spend_limit" && message.includes(RAISE_IT)) return [{ kind: "open_settings", label: "Raise the limit in Needs you" }];
  const own = STEPS[code ?? ""];
  if (own) return [{ kind: own[0], label: own[1] }];
  const def = ERROR_CODES.find((e) => e.code === code);
  return def ? def.next.map((kind) => ({ kind, label: kind === "retry" ? "Ask it again" : NEXT_LABEL[kind] })) : [{ kind: "retry", label: "Ask it again" }];
}
