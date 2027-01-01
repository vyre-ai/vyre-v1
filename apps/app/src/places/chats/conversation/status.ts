// How a turn that ended without a reply reads in a chat. The engine bridge posts it as a turn_status block (modules/engine/handlers/bridge.ts); its name and codes are internal and never shown.
import type { Message, MessageBlock } from "./model.ts";
import { clockIn, currentZones, dateIn, dayIn } from "../../../../../../lib/zones.ts";
import { FAILURE_WORDS } from "../../../../../../lib/words/failure.ts";

const str = (v: unknown): string => (typeof v === "string" || typeof v === "number" ? String(v) : "");
const dataOf = (b: MessageBlock): Record<string, unknown> =>
  typeof b.data === "object" && b.data !== null && !Array.isArray(b.data) ? (b.data as Record<string, unknown>) : {};

/** The block the engine bridge posts when a turn ends without a reply (failed, stopped, parked on an approval). It is never drawn as a card with its own name. */
export const isTurnStatus = (b: Pick<MessageBlock, "type">): boolean => b.type === "turn_status";

/**
 * A line the engine says in the chat as the agent (the model swap, where a chat runs, files moved to Trash): no turn made it, so it has no Details. Its hover card read "Not recorded for this reply"
 * (the owner's rc.20 test), which is true of a line and useless.
 */
export const isSystemLine = (m: Pick<Message, "body" | "blocks">): boolean =>
  m.body.trim() === "" &&
  m.blocks.length > 0 &&
  m.blocks.every((b) => isTurnStatus(b) && ["note", "device_wait", "trashed", "turn_on", "review"].includes(str(dataOf(b).state)));

/** A message that only says a turn failed: no words of its own. A failure that kept the reply's words is never dropped. */
const onlyFailure = (m: Pick<Message, "body" | "blocks">): boolean =>
  m.body === "" && m.blocks.length > 0 && m.blocks.every((b) => isTurnStatus(b) && str(dataOf(b).state) === "failed");

/** The messages without any failure the same agent has since answered, by a reply or by a newer failure, with no person speaking in between. So a retry that works takes the card away, one that fails shows one card, and a failure someone talked past stays. Oldest first in and out; the same array when nothing goes. */
export function withoutAnswered<M extends Pick<Message, "messageId" | "author" | "body" | "blocks">>(
  messages: readonly M[],
): readonly M[] {
  const gone = new Set<string>();
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    if (m.author.kind !== "agent" || !onlyFailure(m)) continue;
    for (const after of messages.slice(i + 1)) {
      if (after.author.kind === "person") break;
      if (after.author.id === m.author.id) {
        gone.add(m.messageId);
        break;
      }
    }
  }
  return gone.size === 0 ? messages : messages.filter((m) => !gone.has(m.messageId));
}

/** The engines Vyre installs by itself (modules/engine/engine-install.ts): the Install button runs the turn again, and the turn waits while Vyre sets the engine up. No command is shown. */
const ENGINES: Record<string, { name: string }> = {
  claude: { name: "Claude" },
  codex: { name: "Codex" },
  grok: { name: "Grok" },
};
/** The program behind an `install:<program>` action, or undefined. */
export const installProgram = (key: string): string | undefined =>
  key.startsWith("install:") && Object.hasOwn(ENGINES, key.slice(8)) ? key.slice(8) : undefined;
/** Why Vyre's own install did not finish, as the turn's block says it (`setup`), in a sentence. */
const SETUP_WORDS: Record<string, string> = {
  offline: "This computer could not reach the download. Check the connection, then try again.",
  checksum: "The download did not match the expected file, so it was not used.",
  disk: "It could not be saved on this computer. Free some space, then try again.",
  failed: "The setup did not finish.",
};

/** What happened, in the one sentence a goal's check-in says too (lib/words/failure.ts). */
const say = (code: string): string => FAILURE_WORDS[code]!.what;

const STATUS_WORDS: Record<
  string,
  { message: string; cause?: string; next?: { key: string; label: string }[]; retryable: boolean }
> = {
  no_account: {
    message: "Connect your AI to get replies.",
    cause: "No AI account is saved for this chat yet.",
    next: [{ key: "connect_ai", label: "Connect your AI" }],
    retryable: true, // Try again is on the card at once: after connecting, one press sends the same message again
  },
  account_unavailable: {
    message: "Your AI account could not be reached just now.",
    next: [{ key: "connect_ai", label: "Check your AI account" }],
    retryable: true,
  },
  "engine.server_off": { message: "Your server is off, so this chat did not run.", retryable: true },
  "engine.device_off": {
    message: "Your computer is off, so this chat did not run.",
    next: [{ key: "run_on_server", label: "Run it on the server instead" }],
    retryable: true,
  },
  "engine.device_gone": {
    message: "Your computer went away in the middle of this.",
    next: [{ key: "run_on_server", label: "Run it on the server instead" }],
    retryable: true,
  },
  "engine.folder_off": {
    message: "The computer that holds this folder is off, or Vyre is closed on it.",
    cause: "Turn it on and open Vyre there, then try again.",
    retryable: true,
  },
  "engine.shared_agent": { message: "Only your own Assistant can work in a folder on your computer.", retryable: false },
  "engine.folder_theirs": { message: "This folder is on another person's computer, so only they can work in it.", retryable: false },
  "engine.folder_model": {
    message: "Working in a folder on your computer needs a Claude sign-in for now. ChatGPT there comes later.",
    next: [{ key: "connect_ai", label: "Pick another AI" }],
    retryable: false,
  },
  "engine.folder_gone": { message: "That folder is not on your computer any more.", retryable: true },
  "engine.folder_removed": {
    message: "This folder was removed from Vyre.",
    cause: "Add it again from your computer to work in it.",
    retryable: false,
  },
  "engine.app_old": { message: "Update the Vyre app on your computer to work in a folder there.", retryable: true },
  "engine.link_insecure": {
    message: "Your server needs a secure link (https) before it can run your chats.",
    retryable: true,
  },
  "engine.cli_missing": {
    message: "The engine is not installed here.",
    next: [{ key: "connect_ai", label: "Connect an account" }],
    retryable: true,
  },
  "engine.license": {
    message: say("engine.license"),
    cause: "Nothing is deleted. Renew the license in Settings, under License, and agents pick up where they left off.",
    retryable: true,
  },
  "engine.no_license": {
    message: say("engine.no_license"),
    cause: "Enter a license code in Settings, under License, and agents start working.",
    retryable: true,
  },
  "engine.license_unreadable": {
    message: say("engine.license_unreadable"),
    cause: "Open Settings, then License.",
    retryable: true,
  },
  "engine.vault_locked": {
    message: say("engine.vault_locked"),
    cause: "Your AI sign-in cannot be opened until you are signed in on a device. Open Vyre there, then send again.",
    retryable: true,
  },
  "validation.not_found": {
    message: say("validation.not_found"),
    cause: "It may have been deleted or moved. Say what to use instead, and send that.",
    retryable: false, // it would look for the same thing again
  },
  "run.hand_in_refused": { message: say("run.hand_in_refused"), retryable: false }, // it would read the same thing again
  "engine.key_held": {
    message: say("engine.key_held"),
    cause: "A person's yes comes first. Approve it in Needs you, and this answer goes on by itself.",
    retryable: false, // the approval runs it again: sending the message again would only ask a second time
  },
  "engine.signin_unopenable": {
    message: say("engine.signin_unopenable"),
    cause: "It was saved under an older key. Sign in again to replace it.",
    next: [{ key: "connect_ai", label: "Sign in again" }],
    retryable: false,
  },
  "engine.signin_missing": {
    message: say("engine.signin_missing"),
    cause: "Sign in again.",
    next: [{ key: "connect_ai", label: "Sign in again" }],
    retryable: false,
  },
  "engine.cli_unusable": {
    message: "This engine cannot run on your computer as it is.",
    cause: "It may not be installed here, or not signed in here, or your computer is not connected.",
    next: [{ key: "connect_ai", label: "Sign in or pick another AI" }],
    retryable: false,
  },
  "engine.closing": { message: "The app was closing, so this waits and runs when it opens again.", retryable: true },
  "engine.vault_unreadable": {
    message: "Your Vault could not be read just now.",
    next: [{ key: "open_vault", label: "Open the Vault" }],
    retryable: true,
  },
  "sandbox.unavailable": {
    message: "This engine cannot run safely on this computer yet.",
    cause:
      "Vyre runs Claude Code, Codex and Grok in a sandbox, and this computer has none it can use. An API key works now.",
    next: [{ key: "connect_ai", label: "Use an API key" }],
    retryable: false,
  },
  "sandbox.wsl_off": {
    message: "Claude Code, Codex and Grok need WSL on Windows.",
    cause:
      "Vyre runs them in a Linux sandbox, and WSL is off on this computer. Turn it on once (admin and a restart), or use an API key now.",
    next: [
      { key: "turn_on_wsl", label: "Turn on WSL (needs admin and a restart)" },
      { key: "connect_ai", label: "Use an API key" },
    ],
    retryable: false,
  },
  "sandbox.wsl_setup": {
    message: "The Windows sandbox could not be set up.",
    cause: "Check the connection, then try again.",
    retryable: true,
  },
  "sandbox.wsl_start": {
    message: "The Windows sandbox did not start.",
    cause: "Try again. If it keeps happening, restart the computer.",
    retryable: true,
  },
  "sandbox.policy": { message: "The engine was kept out of a folder it may not use.", retryable: true },
  "sandbox.net": { message: "The engine's network guard could not start.", retryable: true },
  "engine.mcp_unavailable": { message: "The engine could not reach Vyre's tools.", retryable: true },
  "engine.cli_failed": {
    message: "The engine could not start.",
    cause: "Try again. If it keeps happening, sign in to the account again.",
    next: [{ key: "connect_ai", label: "Check your AI account" }],
    retryable: true,
  },
  "engine.cli_error": { message: "The engine stopped with an error before it replied.", retryable: true },
  "engine.mcp_failed": { message: "The engine could not reach Vyre's tools.", retryable: true },
  "engine.step_limit": {
    message: "The agent took too many steps in one reply, so it was stopped.",
    cause: "Ask for a smaller part of the work.",
    retryable: true,
  },
  "engine.busy": { message: "The engine was still answering an earlier message.", retryable: true },
  "engine.closed": { message: "The engine's session had closed.", retryable: true },
  "engine.compact_unsupported": { message: "This engine cannot compact a chat.", retryable: false },
  "engine.nothing_to_compact": { message: "There is nothing to compact yet.", retryable: false },
  "provider.error": { message: "Your AI provider stopped with an error.", retryable: true },
  "provider.filtered": { message: "Your AI provider declined to answer this.", retryable: false },
  "engine.no_first_token": { message: say("engine.no_first_token"), retryable: true },
  "engine.timeout": { message: say("engine.timeout"), retryable: true },
  "engine.session_gone": {
    message: "The engine lost this chat's earlier session.",
    cause: "Try again: it starts from the chat's summary.",
    retryable: true,
  },
  "engine.model_unavailable": {
    message: "That model cannot run here.",
    next: [
      { key: "pick_model", label: "Choose another model" },
      { key: "run_on_my_computer", label: "Run it on my computer" },
    ],
    retryable: false,
  },
  "engine.no_model": {
    message: say("engine.no_model"),
    cause: "Pick one in the chat's model menu, or set the agent's model in its settings.",
    next: [{ key: "pick_model", label: "Choose a model" }],
    retryable: false,
  },
  "engine.policy_model": {
    message: "This Space only allows certain AI models.",
    cause: "Pick a model the Space allows in the chat's model menu, or set the agent's model in its settings.",
    next: [{ key: "pick_model", label: "Choose a model" }],
    retryable: false,
  },
  "engine.folder_unopened": {
    message: "This chat's folder could not be opened, so nothing was run.",
    cause: "It may have been deleted, or it is no longer shared with you. Put it back, then try again.",
    retryable: true,
  },
  "engine.spend_limit": {
    message: "A spending limit is used up.",
    cause: "Raise it in Needs you, or wait for the limit to start again.",
    retryable: true,
  },
  "engine.no_model_works": {
    message: say("engine.no_model_works"),
    cause: "Check your AI accounts, then try again.",
    next: [{ key: "connect_ai", label: "Open AI accounts" }],
    retryable: true,
  },
  "engine.no_account": {
    message: say("engine.no_account"),
    cause: "No AI account is saved for this chat yet.",
    next: [{ key: "connect_ai", label: "Connect your AI" }],
    retryable: false,
  },
  "engine.account_unavailable": {
    message: say("engine.account_unavailable"),
    next: [{ key: "connect_ai", label: "Check your AI account" }],
    retryable: true,
  },
  "engine.account_unsupported": {
    message: "This engine cannot run on this kind of account yet.",
    cause: "Use an API key for it.",
    next: [{ key: "connect_ai", label: "Use an API key" }],
    retryable: false,
  },
  "engine.unknown_driver": {
    message: "This chat's AI is not one Vyre knows.",
    next: [{ key: "connect_ai", label: "Choose another AI" }],
    retryable: false,
  },
  "provider.auth_failed": {
    message: say("provider.auth_failed"),
    next: [{ key: "connect_ai", label: "Sign in again" }],
    retryable: false,
  },
  "provider.rate_limited": {
    message: say("provider.rate_limited"),
    cause: "Wait for it to reset, or use another account.",
    next: [{ key: "connect_ai", label: "Use another account" }],
    retryable: true,
  },
  "engine.goal_budget": {
    message: say("engine.goal_budget"),
    cause: "Raise the goal's budget, then try again.",
    retryable: true,
  },
  "engine.ai_paused": { message: say("engine.ai_paused"), cause: "An admin can resume it in the Console, under Spend and limits.", retryable: true },
  "engine.goal_budget_busy": { message: say("engine.goal_budget_busy"), retryable: true },
  "provider.unavailable": { message: say("provider.unavailable"), retryable: true },
  "provider.overloaded": { message: say("provider.overloaded"), retryable: true },
  "provider.network": {
    message: say("provider.network"),
    cause: "Check the connection, then try again.",
    retryable: true,
  },
  "provider.context_too_long": {
    message: say("provider.context_too_long"),
    cause: "Compact the chat, then try again.",
    retryable: false,
  },
  "provider.bad_request": { message: "Your AI provider refused this request.", retryable: true },
  "provider.bad_response": { message: "Your AI provider sent a reply Vyre could not read.", retryable: true },
  "provider.bad_address": {
    message: "The address for this AI is not valid.",
    next: [{ key: "connect_ai", label: "Check your AI account" }],
    retryable: false,
  },
  "permission.no_grant": {
    message: "This agent may not use that AI account.",
    next: [{ key: "connect_ai", label: "Choose another account" }],
    retryable: false,
  },
  "engine.post_failed": {
    message: "The reply was written but could not be shown.",
    cause: "Try again.",
    retryable: true,
  },
  turn_timeout: { message: say("turn_timeout"), retryable: true },
  paid_fallback: {
    message: say("paid_fallback"),
    cause: "A paid key could answer. It is in your Tasks for you to say yes.",
    retryable: false,
  },
  host_resumed: {
    message: say("host_resumed"),
    cause: "It carried on by itself from the last step it had finished, in a new reply below.",
    retryable: false,
  },
  host_lost: {
    message: say("host_lost"),
    cause: "It may have done part of the work. Check before running it again.",
    retryable: true,
  },
  host_restarted: {
    message: say("host_restarted"),
    cause: "It may have done part of the work. Check before running it again.",
    retryable: true,
  },
  agent_paused: {
    message: say("agent_paused"),
    cause: "Resume it from its page, then try again.",
    retryable: true,
  },
  // nobody in this chat can resume it, so there is no way forward to offer
  agent_owner_left: { message: say("agent_owner_left"), retryable: false },
  // deleted, or made in a private chat the asker is not in (owner decision, 12 Nov 2026): both read the same, so neither tells a hidden agent from a gone one
  agent_gone: { message: say("agent_gone"), retryable: false },
  asker_out: {
    message: "The agent did not go on.",
    cause: "The person who asked for this can no longer open this chat. Ask the agent yourself and it runs for you.",
    retryable: false,
  },
  no_asker: {
    message: "No one asked for this, so it did not run.",
    cause: "It started by itself, and Vyre does not know who it was for. Ask the agent yourself and it runs for you.",
    retryable: false,
  },
};

/** A code with no words of its own reads as its family: still what happened, never "did not finish". */
const FAMILY_WORDS: Record<string, { message: string; retryable: boolean }> = {
  sandbox: { message: "The engine's sandbox could not start.", retryable: true },
  provider: { message: "Your AI provider could not answer this one.", retryable: true },
  permission: { message: "This agent was not allowed to do that.", retryable: false },
};
/** The words for a code: its own, else its family's, else the plain fallback (an error Vyre has no code for). */
export function wordsFor(code: string): {
  message: string;
  cause?: string;
  next?: { key: string; label: string }[];
  retryable: boolean;
} {
  return (
    STATUS_WORDS[code] ??
    FAMILY_WORDS[code.split(".")[0] ?? ""] ?? { message: "That reply did not finish.", retryable: true }
  );
}
/**
 * The other way out of "Connect your AI to get replies", by who is reading (the same two ways the composer's no-AI line offers: connect yours, or set a Space AI key). A member is told to ask an admin;
 * an owner or admin gets the action. Any other code has none.
 */
export function spaceKeyWay(
  code: string,
  canSetSpaceKey: boolean,
): { line: string; action?: { key: string; label: string } } {
  if (code !== "no_account" && code !== "engine.no_account") return { line: "" };
  return canSetSpaceKey
    ? { line: "", action: { key: "set_space_key", label: "Set a Space AI key" } }
    : { line: "Or ask an admin to add a Space AI key." };
}
/** The codes with words of their own (status.test.ts checks every code a turn can fail with is here). */
export const KNOWN_CODES: readonly string[] = Object.keys(STATUS_WORDS);

/** How to turn WSL on, as the chat says it: the same steps as sandbox/src/wsl/wsl.ts TURN_ON_WSL_STEPS (status.test.ts keeps them equal). */
export const TURN_ON_WSL_TEXT =
  "To turn on WSL: open the Start menu, type PowerShell, and choose Run as administrator. Run: wsl --install --no-distribution. Then restart the computer. Vyre sets up its sandbox by itself on the next Claude Code, Codex or Grok reply.";

/** How a turn_status block reads: a failed turn is the inline error row with a plain sentence and one action; a stopped or parked turn is a quiet line. */
export type StatusView =
  | { kind: "error"; block: MessageBlock }
  | { kind: "note"; id: string; text: string }
  | { kind: "turnon"; id: string; taskId: string }
  | { kind: "approval"; id: string; taskId: string }
  | { kind: "wait"; id: string; text: string; action: { key: string; label: string } };

/** The line of a chat that waits for the person's computer (lane l-runson), and its one action. */
export const DEVICE_WAIT_TEXT = "Your computer is off. This chat runs when it is back.";
export const RUN_ON_SERVER = { key: "run_on_server", label: "Run it on the server instead" } as const;

/** "at 3:12 AM" for a time later today, "tomorrow at 3:12 AM", or "on Mon 9 Nov at 3:12 AM" for another day, in the Space's time zone (the same clock every member reads). */
export function resetWords(at: number, now: number = Date.now(), zone: string = currentZones().space): string {
  const clock = clockIn(at, zone);
  const day = dayIn(at, zone) - dayIn(now, zone);
  if (day === 0) return `at ${clock}`;
  if (day === 1) return `tomorrow at ${clock}`;
  return `on ${dateIn(at, zone, now)} at ${clock}`;
}

/** Why a turn stopped, in words: never a bare "Stopped." (owner, 4 Nov 2026). */
export function stoppedWords(
  reason: string,
  by?: StoppedBy,
  who?: { meId: string; nameOf(id: string): string },
): string {
  // who pressed Stop, when the server says (a stop it cannot name is absent: the words below stand, as they do for an old turn). A person's own stop is "You stopped this."; another's names them.
  // A system stop (a time-out, a lost lease, the app closing, a limit, an update) keeps its own words.
  const named = by !== undefined && by.kind !== "system" && by.id !== "" ? by : undefined;
  if (named !== undefined && who !== undefined && (reason === "stop" || reason === "")) {
    const me = named.id === who.meId;
    return me
      ? "You stopped this. The steps so far are kept."
      : `Stopped by ${who.nameOf(named.id)}. The steps so far are kept.`;
  }
  if (named !== undefined && who !== undefined && reason === "interrupt" && named.id !== who.meId)
    return `Stopped because ${who.nameOf(named.id)} sent a new message while it was working. It answers that one next.`;
  switch (reason) {
    case "interrupt":
      return "Stopped because a new message came in while it was working. It answers that one next.";
    // said once, under the reply where the person is looking: the composer no longer repeats it (owner walk, 12 Nov)
    case "stop":
      return "Stopped. The steps so far are kept.";
    case "limit":
      return "Stopped because it reached a spending or turn limit.";
    case "paused":
      return "Paused at a safe point: it reached a limit you set. Raise the limit to let it go on, or stop it.";
    case "left":
      return "Stopped because the person it was working for left.";
    case "moved":
      return "Stopped because the task was handed to someone else.";
    case "closing":
      return "Waiting: the app was closing. It runs when the app opens again.";
    case "update":
      return "Stopped for an update. Your message is kept.";
    case "lease":
      return "Stopped because the server it was running on went away. Send it again.";
    default:
      return "Stopped, and no reason was recorded. Send it again.";
  }
}

/** Who stopped a turn, as the server records it (turn_status data.stoppedBy): absent when it cannot say. */
export interface StoppedBy {
  id: string;
  kind: "person" | "guest" | "agent" | "system";
}
const stoppedByOf = (v: unknown): StoppedBy | undefined => {
  const o = v !== null && typeof v === "object" ? (v as Record<string, unknown>) : null;
  const kind = o?.["kind"];
  return o !== null &&
    typeof o["id"] === "string" &&
    (kind === "person" || kind === "guest" || kind === "agent" || kind === "system")
    ? { id: o["id"], kind }
    : undefined;
};

export function statusView(
  b: MessageBlock,
  opts?: { admin?: boolean; details?: boolean; meId?: string; nameOf?: (id: string) => string },
): StatusView {
  const admin = opts?.admin;
  const d = dataOf(b);
  const state = str(d.state);
  if (state === "note" && str(d.text) !== "") return { kind: "note", id: b.id, text: str(d.text) };
  // an agent has tools off that its owner can turn on: the question is here too (turn-on-card.tsx)
  if (state === "turn_on" && str(d.taskId) !== "") return { kind: "turnon", id: b.id, taskId: str(d.taskId) };
  // a chat pinned to the person's computer waits for it, quietly, with the way to run it on the server instead
  if (state === "device_wait")
    return { kind: "wait", id: b.id, text: str(d.text) || DEVICE_WAIT_TEXT, action: { ...RUN_ON_SERVER } };
  // files an agent wrote into a folder under Review changes (modules/engine/goal-folder.ts): the line carries Allow, which puts them in the folder
  if (state === "review" && str(d.text) !== "" && str(d.changesetId) !== "")
    return { kind: "wait", id: b.id, text: str(d.text), action: { key: `allow_changes:${str(d.changesetId)}`, label: "Allow" } };
  // files a terminal agent deleted in goal/ went to Vyre's Trash (modules/engine/goal-folder.ts): the line carries Undo, which brings them back
  if (state === "trashed" && str(d.text) !== "" && Array.isArray(d.fileIds))
    return {
      kind: "wait",
      id: b.id,
      text: str(d.text),
      action: {
        key: `undo_trash:${(d.fileIds as unknown[]).filter((x): x is string => typeof x === "string").join(",")}`,
        label: "Undo",
      },
    };
  // the chat was answered by another account because the person's own sign-in is locked on this server: the one line carries Unlock, which opens the same small sheet as the banner
  if (state === "key_locked" && str(d.text) !== "")
    return { kind: "wait", id: b.id, text: str(d.text), action: { key: "unlock_vault", label: "Unlock" } };
  // a reply that was ended so Vyre could update (host/src/daemon): one quiet line, and Continue runs that turn again, with the same message, on the same account
  if (state === "stopped_for_update" && str(d.text) !== "")
    return str(d.turnId) !== ""
      ? {
          kind: "wait",
          id: b.id,
          text: str(d.text),
          action: { key: `continue_turn:${str(d.turnId)}`, label: "Continue" },
        }
      : { kind: "note", id: b.id, text: str(d.text) };
  if (state === "cancelled")
    return {
      kind: "note",
      id: b.id,
      text: stoppedWords(
        str(d.reason),
        stoppedByOf(d.stoppedBy),
        opts?.meId !== undefined && opts.nameOf ? { meId: opts.meId, nameOf: opts.nameOf } : undefined,
      ),
    };
  if (state === "waiting" && str(d.taskId) !== "") return { kind: "approval", id: b.id, taskId: str(d.taskId) };
  if (state === "waiting") return { kind: "note", id: b.id, text: "Waiting for your approval." };
  // a goal's budget: the work goes on when it is raised, so there is no time to say and nothing to press here
  if (str(d.code) === "engine.goal_budget" && typeof d.waits === "number" && Number.isFinite(d.waits))
    return { kind: "note", id: b.id, text: `${say("engine.goal_budget")} This goes on when the budget is raised.` };
  if (str(d.code) === "engine.goal_budget_busy" && typeof d.waits === "number" && Number.isFinite(d.waits))
    return { kind: "note", id: b.id, text: `${say("engine.goal_budget_busy")} This goes on when that is finished.` };
  // somebody paused all AI: their reason is in the words the server sends
  if (str(d.code) === "engine.ai_paused" && typeof d.waits === "number" && Number.isFinite(d.waits))
    return { kind: "note", id: b.id, text: `${str(d.detail) || say("engine.ai_paused")}${/[.!?]$/.test(str(d.detail) || ".") ? "" : "."} This goes on when AI is resumed.` };
  // a full AI plan: the work was not lost and goes on by itself, so this is a wait, with the way to start it now
  const paid = str(d.code) === "paid_fallback";
  if ((paid || str(d.code) === "provider.rate_limited") && typeof d.waits === "number" && Number.isFinite(d.waits)) {
    const text = paid && d.refused === true
      ? `Your AI key was refused. Another key could answer and needs your OK: say yes in Tasks.`
      : paid
      ? `This account is out for now. This goes on by itself when it is back, or at once if you say yes to the paid key in Tasks.`
      : `Your AI account reached its usage limit. This goes on by itself ${resetWords(d.waits)}.`;
    return str(d.turnId) !== ""
      ? { kind: "wait", id: b.id, text, action: { key: `continue_turn:${str(d.turnId)}`, label: "Try now" } }
      : { kind: "note", id: b.id, text };
  }
  let w = wordsFor(str(d.code));
  if (paid && d.refused === true) w = { message: "Your AI key was refused. Another key could answer and needs your OK.", cause: "Say yes in your Tasks.", retryable: false };
  // these say which model, which rule or whose limit in their own words
  const own = ["engine.model_unavailable", "engine.policy_model", "engine.spend_limit"].includes(str(d.code));
  if (own && str(d.detail) !== "") w = { ...w, message: str(d.detail) };
  // the sentence for a limit already says what to do; what it stopped does not start by itself after a raise, so Try again is here for then
  if (str(d.code) === "engine.spend_limit" && str(d.detail) !== "") w = { message: w.message, retryable: true };
  // The engine that is missing is named with one button that installs it, and why the last try did not finish; one that has no build for this computer offers another account only. The reason the
  // Vault refused is the one it gave.
  const engine = Object.hasOwn(ENGINES, str(d.program)) ? ENGINES[str(d.program)] : undefined;
  if (str(d.code) === "engine.cli_missing" && engine) {
    const setup = str(d.setup);
    if (setup === "unsupported")
      w = { message: `${engine.name} cannot run on this computer.`, next: w.next ?? [], retryable: false };
    else {
      const cause = SETUP_WORDS[setup];
      w = {
        message: cause ? `${engine.name} could not be set up here.` : `${engine.name} is not installed here.`,
        cause: cause ?? "Vyre can set it up for you.",
        next: [{ key: `install:${str(d.program)}`, label: `Install ${engine.name}` }, ...(w.next ?? [])],
        retryable: false,
      };
    }
  }
  // the engine cannot run here: the same plain reasons as the connect card (engine.providers.list), the program is missing or its sign-in needs doing again
  if (str(d.code) === "engine.cli_unusable" && Object.hasOwn(ENGINES, str(d.cli))) {
    const name = ENGINES[str(d.cli)]!.name;
    w =
      d.cliMissing === true
        ? {
            message: `${name} is not installed on this computer. Install it, or pick another AI.`,
            next: [
              { key: `install:${str(d.cli)}`, label: `Install ${name}` },
              { key: "connect_ai", label: "Pick another AI" },
            ],
            retryable: false,
          }
        : {
            message: `Sign in to ${name} again.`,
            next: [
              { key: str(d.account) !== "" ? `sign_in:${str(d.account)}` : "connect_ai", label: "Sign in again" },
              { key: "connect_ai", label: "Pick another AI" },
            ],
            retryable: false,
          };
  }
  // a missing sign-in opens Settings > Your AI at that account, not the generic connect flow
  const authFailed =
    str(d.code) === "engine.signin_missing" ||
    str(d.code) === "engine.signin_unopenable" ||
    str(d.code) === "provider.auth_failed";
  // a failure that names the account says which account is wrong and what happened to it: a key is replaced, a sign-in is done again
  const accountName = str(d.accountName).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const accountKind = str(d.accountKind);
  const accountTarget = str(d.providerId) !== "" ? str(d.providerId) : str(d.account);
  if (authFailed && accountName !== "" && accountKind === "api_key" && accountTarget !== "")
    w = {
      message: `The key of ${accountName} was refused.`,
      next: [{ key: `replace_key:${accountTarget}`, label: "Replace the key" }],
      retryable: true,
    };
  else if (authFailed && accountName !== "" && accountKind === "subscription" && accountTarget !== "")
    w = {
      message: `The sign-in of ${accountName} expired.`,
      next: [{ key: `sign_in:${accountTarget}`, label: "Sign in again" }],
      retryable: true,
    };
  else if ((str(d.code) === "engine.signin_missing" || str(d.code) === "provider.auth_failed") && str(d.account) !== "")
    w = { ...w, next: [{ key: `sign_in:${str(d.account)}`, label: "Sign in again" }] };
  if (str(d.code) === "engine.vault_unreadable" && str(d.reason) !== "")
    w = { ...w, cause: `The Vault answered: ${str(d.reason)}.` };
  // a usage limit that said when it lifts: the time is in the sentence (the reader's own clock), not left for them to guess
  if (str(d.code) === "provider.rate_limited" && typeof d.resetsAt === "number" && Number.isFinite(d.resetsAt))
    w = { ...w, cause: `It can be used again ${resetWords(d.resetsAt)}. Or use another account now.` };
  // the engine process stopped and said nothing a person can use: the sentence never stands alone, the exit code is the reason there is
  if (str(d.code) === "engine.cli_error") {
    // the engine named a setup cause on the server: say it plainly, and that trying again will fail the same way until it is fixed (no Retry)
    const why = str(d.why);
    if (why === "sandbox")
      w = {
        message: "The engine could not start on this server.",
        cause:
          admin === true
            ? "This server needs an update before Claude Code can run here. On the server run `vyre-server update` (or ask whoever manages it), then send the message again."
            : "The server will not let the sandbox start. Trying again will fail the same way until the server is fixed. Tell the Space owner or an admin. Send the message again once they have fixed it.",
        retryable: false,
      };
    else if (why === "image")
      w = {
        message: "The engine could not start on this server.",
        cause:
          admin === true
            ? "This server needs an update before agent computers can start. On the server run `vyre-server update`, then try again."
            : "The engine's image is not on the server. Trying again will fail the same way until it is installed. Tell the Space owner or an admin. Send the message again once they have fixed it.",
        retryable: false,
      };
    else {
      // a screen with no Details to open (the new chat) says neither sentence
      const help =
        opts?.details === false
          ? ""
          : admin === true
          ? "If it keeps happening, open Details and use Report to send it to Vyre."
          : "If it keeps happening, open Details and tell the Space owner or an admin.";
      w = {
        ...w,
        message: "The engine stopped before it replied.",
        cause:
          str(d.exit) !== "" ? `It stopped with an error. Try again. ${help}`.trim() : `It gave no reason. Try again. ${help}`.trim(),
      };
    }
  }
  // the engine's own short words, when the server sends them: they are the reason, and only without them is there none
  if (str(d.said) !== "") w = { ...w, cause: str(d.said) };
  return {
    kind: "error",
    block: {
      ...b,
      type: "error",
      data: {
        code: str(d.code),
        message: w.message,
        ...(w.cause ? { cause: w.cause } : {}),
        next: w.next ?? [],
        retryable: w.retryable,
        turnId: str(d.turnId),
        steps: [...(str(d.code) ? [["Code", str(d.code)]] : []), ["Reply", str(d.turnId)]],
      },
    },
  };
}

/** "Olivia's Mac, then the Northwind server": where a turn ran, in order, as its details say it. */
export function ranOnText(ran: ReadonlyArray<{ kind: string; name: string }>): string {
  const word = (r: { kind: string; name: string }): string =>
    r.kind === "space" && /^the /.test(r.name) ? r.name.charAt(0).toUpperCase() + r.name.slice(1) : r.name;
  return ran.map((r, i) => (i === 0 ? word(r) : r.name)).join(", then ");
}
