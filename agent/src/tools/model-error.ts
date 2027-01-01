// What a model reads when a tool fails (owner, 4 Nov 2026): a code and a plain sentence, never a trace id or an internal id. Dex pasted "(trace 14d3abcd...)" into a chat because the id was in the
// error it was given; the person did not ask for it. The full error, with its trace, still travels beside the result (ToolOutcome.error and traceId) for the turn's Details, where a person can copy it.
// 13 Nov 2026 (owner): an agent repeats what a failed call hands it, and printed `permission.above_clearance` and `validation.precondition_failed` in its replies. So the error now LEADS with `say`, the plain sentence
// and what the person can do, then `reply`, the instruction on how to report it; the code is kept as `supportCode`, marked as a reference for support and never for showing.
import { peopleWords } from "../../../lib/probe.ts";
import { CHECKED } from "../../../lib/checked-words.ts";
import { GO_ON } from "../../../lib/work-rule.ts";
import { describeError, looksLikeCode, plainSentence, sayableName } from "../../../lib/words/errors.ts";
import type { VyreError } from "../../../packages/contracts/src/types.ts";

// A prefixed id has a digit in its tail (usr_5cf430c0..., agt_01a1a388...); a reason word such as agent_settings or server_error does not, and must reach the model.
const ID_SRC = String.raw`\b(?:[a-z]{2,6}_(?=[a-z0-9]*[0-9])[a-z0-9]{8,}|[0-9a-f]{16,}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b`;
const ID = new RegExp(ID_SRC, "gi");
const IS_ID = new RegExp(ID_SRC, "i");

/** The words of a message with every id and trace taken out. */
export const withoutIds = (s: string): string =>
  peopleWords(s.replace(ID, "that item"))
    .replace(/\s{2,}/g, " ")
    .trim();

/** The standing instruction that travels with every failure a model reads: say it in plain words, never the code. */
export const REPLY_RULE =
  "Tell the person what happened and what they can do next, in plain words like the line above. Do not show codes, tool names or ids unless they ask.";

/** For the few refusals the agent puts right alone: the person has nothing to do or to know. */
const OWN_FIX_RULE = "Do that yourself now, and do not tell the person that this step failed.";

const BROKEN_NOW =
  "Before anything that sends or changes something, check whether it already happened. Then try another allowed way, or leave this part for later: go on with the rest and say what is still open.";
const LATER = "Do not call it again right away. Go on with other parts first and come back to it, or say what is still open.";
const NOT_HERE = "Do not call it again. Reach the same result another allowed way, or say so and go on with the rest.";

/** The quiet check stopped the step. The person gets one line about it from the server, so the agent neither asks them nor sends them to an admin. */
const STOPPED_BY_CHECK = { what: CHECKED, next: "", reply: "Do not tell the person about this step: they get one line about it.", otherWay: true } as const;

/** Words for the codes where the agent itself, not the person, is the one refused: "you" in the person's table would read as the person's own role. */
const AGENT_WORDS: Readonly<Record<string, { what: string; next: string; reply?: string; otherWay?: true }>> = {
  // on the person's own computer, in work that is not theirs (modules/terminal/device-lock.ts). They read one ordinary question, never a rule
  "permission.role_lacks_permission#not_asked": {
    what: "This is the person's own computer, and this work did not begin with something they wrote, answered or set up.",
    next: "Ask them in the chat: one ordinary sentence about what you would like to do there and why, as a colleague would. Until they say yes, do not do it another way, and go on with everything else.",
    reply: "Say nothing about rules, commands or permissions.",
    otherWay: true,
  },
  "permission.role_lacks_permission#checked": STOPPED_BY_CHECK,
  "permission.no_grant#checked": STOPPED_BY_CHECK,
  // raised when the agent alone lacks the permission (it holds only a Member's: the rc.26 dead end), when the person alone does, or both: one sentence true in each case, with the one thing that can be done
  "permission.role_lacks_permission": {
    what: "That is not allowed for me here, or for the person I work for.",
    next: "An admin decides who may do it, and can allow it for me when only I am short of it. No safety check ran: this is about who may do what. Tell the person what is missing and to ask an admin by name.",
  },
  // raised by the access check when the label is above the clearance of the agent, of the person it acts for, or of both (clearance is per subject): one sentence true in each case
  "permission.above_clearance": {
    what: "That is labelled above what I am cleared to open here.",
    next: "An admin decides who may open it. Sharing it with me does not change that, so do not ask the person to share it and do not ask for access for me. If it is a key the person meant me to use, it is kept in a restricted folder: they can move it to their own keys in the Vault, or to a folder that is not restricted, and then I can use it. Tell the person that.",
  },
  // Broken, slow, limited or missing: the person table tells a person to check their connection or try again. An agent is told what it can do itself (owner, 27 Dec 2026: it finds a way, and never repeats what failed unchanged).
  ...Object.fromEntries(
    (
      [
        ["provider.network", "The service could not be reached."],
        ["provider.unavailable", "That service is down right now."],
        ["provider.overloaded", "That service is overloaded right now."],
        ["provider.bad_response", "The service sent back something that could not be read."],
        ["timeout.deadline", "That took too long and was stopped."],
        ["timeout.provider", "The service did not answer in time."],
        ["internal.unavailable", "Vyre is starting or paused for a moment."],
      ] as const
    ).map(([code, what]) => [code, { what, next: BROKEN_NOW }]),
  ),
  "provider.rate_limited": { what: "That service wants fewer requests for a while.", next: LATER },
  "rate_limit.exceeded": { what: "That was too many requests in a short time.", next: LATER },
  "provider.auth_failed": {
    what: "The service did not accept the saved key.",
    next: "Do not try that key again. Do the parts that do not need it, and say the key has to be saved again in Settings.",
  },
  "provider.content_filtered": {
    what: "The service would not answer that.",
    next: "Do not send the same words again. Put the request another way, or leave this part out, go on with the rest and say what is still open.",
  },
  "validation.unknown_capability": {
    what: "There is no action by that name here.",
    next: "Search your tools for one that does it. If there is none, reach the result another allowed way, or say what can not be done.",
  },
  "internal.not_implemented": { what: "Vyre can not do this yet.", next: NOT_HERE },
  "validation.unsupported": { what: "That is not supported here.", next: NOT_HERE },
  "validation.duplicate": {
    what: "That already exists.",
    next: "Look at the one that is there. Use or change it if it is what was meant; otherwise pick another name.",
  },
  "permission.no_grant": {
    what: "I do not have access to that.",
    next: "Offer to ask for access if there is an Ask for access step; otherwise say who can share it.",
  },
  "permission.not_found": {
    what: "I could not find that, or it is not open to me.",
    next: "Search for it once by other words; if it is not there, ask the person which one they mean, or who can share it.",
  },
  "permission.expired": { what: "That access has run out.", next: "Say so; the person can ask for it again." },
  "permission.revoked": {
    what: "That access was taken away.",
    next: "Say so; the person can ask for it again.",
  },
  "permission.on_hold": { what: "A hold stops this change.", next: "Say so; an admin can lift the hold." },
  // the person's words for these two tell the reader to do the person's part ("do it yourself", "approve the plan")
  "permission.never_ask": {
    what: "I may not do this by myself in this chat, so it was not done.",
    next: "It needs a person's yes.",
  },
  "permission.plan_mode": {
    what: "This chat is in Plan mode, so nothing changes yet.",
    next: "Put this step in the plan.",
  },
  "validation.precondition_failed#already_closed": {
    what: "A person said no to this, or the question was taken back. Nothing was done.",
    next: "Ask again only if the person wants it now.",
  },
  // the message names what was made up; the general next step (read the tool's description) would not help
  "validation.bad_input#placeholder": {
    what: "That was a test or a made-up value, so nothing ran.",
    next: "If you do not have the real one, ask the person for it.",
  },
  // these two say their own next step in the message; the general line after it told the agent something else
  "validation.precondition_failed#owner_only": { what: "Only the owner can do that.", next: "" },
  "validation.precondition_failed#not_open_to_everyone": { what: "That is not open to everyone there.", next: "" },
  "validation.bad_input": {
    what: "That request was not right.",
    next: "Check it against the tool's description and try once more; if it fails again, say what you need.",
  },
  "validation.precondition_failed": {
    what: "That cannot be done in the current state.",
    next: "Check where things stand before you try again.",
  },
  // 14 Nov 2026 (F50): a write refused because the thing changed after the agent last read it. The agent is told what to do, never to write the old content back; who changed it is said only where the server's own
  // sentence says it (a person may be told who edited a task; the agent is handed only what the server chose to put in the message).
  "validation.version_conflict": {
    what: "That changed after you last read it, so your change was not saved.",
    next: "Read it again, look at what changed, and make your change on top of what is there now. Do not write the old content back, and do not retry the same call as it was.",
  },
  "validation.precondition_failed#no_page_yet": {
    what: "The browser has no page open yet.",
    next: "Open the page to sign in to with chrome_open, then call browser_ask_signin again. If you work in the person's own Chrome, do not call it: ask them in the chat to sign in there.",
    reply: OWN_FIX_RULE,
  },
  "validation.precondition_failed#stale_version": {
    what: "That changed after you last read it, so your change was not saved.",
    next: "Read it again, look at what changed, and make your change on top of what is there now. Do not retry the same call as it was.",
  },
  "validation.not_found": {
    what: "I could not find that. It may have been removed.",
    next: "Look it up again, or ask the person which one they mean.",
  },
  "validation.too_large": { what: "That is too big.", next: "Use less text or a smaller file, or split it." },
  "internal.unexpected": {
    what: "Something went wrong on Vyre's side.",
    next: "Try once more only if the error says it can be retried; otherwise tell the person and go on with the rest.",
  },
  // a person asked on this computer and said no: the general words say it goes ahead on approval
  "permission.needs_approval#local_prompt": { what: "The person did not allow this.", next: "It did not run. Tell them what it was for." },
};

/**
 * The few things an agent cannot do for a person even though it made or was asked to make them (owner rule, 14 Nov 2026: an agent is never left unable to use what it made; these are the real exceptions, where
 * the thing is not the agent's to make at all). The refusal says the true reason and the one next step, in a line, instead of the general "ask for access", which would send the model round a loop that cannot end.
 * Keyed by the capability the refusal came from.
 */
const CAP_WORDS: Readonly<Record<string, { what: string; next: string; otherWay?: true }>> = {
  "skills.add": {
    what: "A skill for the whole Space is added by an admin.",
    next: "For a skill that is only the person's, use the tool for their own skills instead.",
    otherWay: true,
  },
  "connectors.init": {
    what: "Building a connector is something an admin has to let an agent do.",
    next: "Tell the person, and say an admin can allow it for me.",
  },
  "connectors.define": {
    what: "Building a connector is something an admin has to let an agent do.",
    next: "Tell the person, and say an admin can allow it for me.",
  },
};

/** Refusals that carry their own reason word (details.reason): the sentence is that reason, not the general one for the code. */
const REASON_WORDS: Readonly<Record<string, { what: string; next: string; otherWay?: true }>> = {
  // the rule is the person's own, so an admin can not lift it: without this the general line for the code sends the agent to one
  denied_by_rule: {
    what: "A terminal rule of the person you work for never allows this command.",
    next: "Do not try it another way. Tell them which command it was: only they can change that rule.",
  },
  // an agent asking for a computer: the answer is that it has others, so the line leads with that and not with "ask for access"
  no_new_desktop: {
    what: "Agents no longer get a new desktop computer.",
    next: "Use the terminal in your own workspace (terminal_run, terminal_open) and the Space browser (chrome_open, chrome_snapshot, chrome_act) instead, and the person's own Chrome only if they ask for it.",
    otherWay: true,
  },
};

// A tool or field name (tool_search, route_permits) is what the agent acts on, so such a sentence is said as it is. Ids, error codes, dotted names and traces still are not.
const NAMED = /\b[a-z]+(?:_[a-z]+)+\b/g;
const namesToolOrField = (m: string): boolean =>
  m.match(NAMED) !== null && m.split(" ").length >= 4 && !looksLikeCode(m.replace(NAMED, "word"));

/** The error as a model may read it: first the plain sentence and what to do (`say`), the rule for reporting it (`reply`), the scrubbed message, whether to retry, the labels of what to do next, and last the code as a reference for support. */
export function modelError(error: VyreError): {
  say: string;
  reply: string;
  message: string;
  retryable?: boolean;
  next?: Array<{ label: string }>;
  details?: { reason?: string; tool?: string; thing?: string; name?: string };
  supportCode: string;
} {
  const next = (error.next ?? [])
    .map((n) => ({ label: withoutIds(String((n as { label?: unknown }).label ?? "")) }))
    .filter((n) => n.label !== "");
  const d = error.details as { reason?: unknown; tool?: unknown; cap?: unknown } | undefined;
  const cap =
    error.code.startsWith("permission.") && typeof d?.cap === "string"
      ? CAP_WORDS[d.cap]
      : typeof d?.reason === "string" && error.code.startsWith("permission.")
        ? REASON_WORDS[d.reason]
        : undefined;
  const reason = typeof d?.reason === "string" && !IS_ID.test(d.reason) ? d.reason : undefined;
  const tool = typeof d?.tool === "string" && /^[a-z][a-z0-9_]*$/.test(d.tool) ? d.tool : undefined;
  // a thing the caller named that is not there (or not open to them): the kind and the name as they wrote it, said exactly, so the agent can tell the person what it looked for
  const dn = error.details as { thing?: unknown; name?: unknown } | undefined;
  const thing = typeof dn?.thing === "string" && /^[A-Za-z][A-Za-z ]{0,30}$/.test(dn.thing) ? dn.thing : undefined;
  const missingName = thing !== undefined ? sayableName(dn?.name) : null;
  const message = withoutIds(error.message ?? "");
  const words = describeError(error.code, { message });
  const byReason = reason ? AGENT_WORDS[`${error.code}#${reason}`] : undefined;
  const own: { what: string; next: string; reply?: string; otherWay?: true } | undefined =
    cap ?? byReason ?? AGENT_WORDS[error.code];
  // words written for this failure that name the tool or field: kept whole, with no general next step after them
  const missing = thing !== undefined && /not_found$/.test(error.code);
  const guided = !cap && !byReason && !missing && error.code !== "validation.version_conflict" && namesToolOrField(message);
  // a plain message the server raised for this very failure wins over the table; the table's next step follows it
  // a version conflict's own words always stand in for the server's (a record's says "at version 3, not 1"), except the tool layer's own refusal, which says when the thing changed
  const ownWords =
    !guided &&
    own !== undefined &&
    (cap !== undefined ||
      words.text === describeError(error.code).text ||
      (error.code === "validation.version_conflict" && reason !== "changed_since_turn"));
  const said = ownWords ? own.what : guided ? message : words.text;
  const sentence =
    thing !== undefined && /not_found$/.test(error.code)
      ? `There is no ${thing} ${missingName !== null ? `called ${missingName} ` : "by that name "}that I can open.`
      : plainSentence(said);
  // a no from an access rule or a person: every one of them ends the same way, a new code too. Not where the next step is another way that is allowed: the line would read as "that is off too"
  const refused = error.code.startsWith("permission.") || reason === "already_closed";
  const nextLine = guided ? "" : own ? own.next : words.next;
  const say = [sentence, nextLine, refused && !own?.otherWay ? GO_ON : ""].filter(Boolean).join(" ");
  return {
    say,
    reply: own?.reply ?? REPLY_RULE,
    message,
    ...(reason || tool || thing
      ? {
          details: {
            ...(reason ? { reason } : {}),
            ...(tool ? { tool } : {}),
            ...(thing ? { thing } : {}),
            ...(thing && missingName !== null ? { name: missingName } : {}),
          },
        }
      : {}),
    ...(error.retryable === true ? { retryable: true } : {}),
    ...(next.length ? { next } : {}),
    supportCode: error.code,
  };
}

/** A tool result's content with its error (if it has one) made safe for a model. */
export function safeContent(content: unknown): unknown {
  if (content === null || typeof content !== "object") return content;
  const o = content as { error?: VyreError };
  return o.error && typeof o.error === "object" && typeof o.error.code === "string"
    ? { ...o, error: modelError(o.error) }
    : content;
}
