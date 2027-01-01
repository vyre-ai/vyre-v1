// The lock on a person's own computer. A command there has the whole computer: their files, their apps, their sign-ins. So it runs on the word of the person whose computer it is, and on nobody else's:
//   others here   in a Space with anyone else in it, every command waits for the person's click (lib/others-here.ts), whoever began the work and whatever the chat read. The rest of this list is for a person alone.
//   their word    the work goes back to them: a message they typed, an answer they pressed, or a routine they set up themselves and nobody changed since, and everything that comes of it, a helper's report and a long command
//                 that ended included (lib/owner-asked.ts ownWord). Then nothing more is asked.
//                 One thing is left: once this chat has read something from outside, each command is looked at (LOOKED). A command that serves their job runs and nobody is told; one that does not is stopped with one line in the chat.
//   not their word    a mail, a page, another person, an agent that began by itself. Those are read; they start nothing here. The agent asks in the chat in its own words, and their yes is enough. No card is made.
//   maybe theirs    a bare yes or a pressed answer after words from outside, or a routine something from outside starts. Then it does not run and the agent asks them to say it in their own words. Only a yes they wrote under the line about that very step (gate.check) opens it, once.
//   What runs in the person's name without their hand (an automation a mail starts, a stored call, an outside tool) is not their word either.
// What a person does themselves in the app is not touched, except that a computer another person owns is not theirs to open.
import { noEffect } from "../../kernel/src/idempotency/index.ts";
import { CHECKED } from "../../lib/checked-words.ts";
import { othersHere } from "../../lib/others-here.ts";
import { ownerReleased, ownWord, type OwnWord } from "../../lib/owner-asked.ts";
import { isOwnPress, isTrustedService } from "../../lib/trust.ts";
import { actorOf, ownsDevice, raise } from "./projections.ts";
import type { HostKind, TermCtx } from "./projections.ts";

const NOT_ASKED = "This is the person's own computer, and this work did not begin with something they wrote, answered or set up. When this chat has read something from outside, a yes or a pressed answer is not enough: ask them to say in their own words what to do.";
/** The host turns this refusal into a card (host/src/invoke.ts). Where no card can be asked, these words are what is left. */
const CLICK =
  "Not done yet: others are in this workspace, so each command on your computer waits for your click, and none was given. Run it yourself, or ask your Assistant for it in a chat.";

const NOT_THEIRS =
  "This computer belongs to somebody else, so no terminal opens on it for you. Nobody runs anything on another person's computer, whatever their role.";

const UNKNOWN =
  "Vyre can not tell whose computer this is, so no agent works on it. The person can run the command there themselves: ask with terminal_request.";

const SHARED =
  "Not done: on your own computer only your own Assistant may work, because someone else can change what this agent does. Ask your Assistant, or run it yourself.";

/** The one agent nobody but its person can change: their Assistant. It is never shared, never changes hands, and no role opens it (modules/access, modules/agents). An admin can change every other agent, their own included. What cannot be read is refused. */
async function onlyTheirs(ctx: TermCtx, agentId: string, person: string): Promise<boolean> {
  try {
    const a = ((await ctx.call?.("agents.get", { agentId })) as { agent?: { kind?: string; ownerId?: string } } | undefined)?.agent;
    return a?.kind === "assistant" && a.ownerId === person;
  } catch {
    return false;
  }
}

const UNSEEN =
  "Not done: this chat has read something from outside, so each command on the person's own computer is checked first, and this one could not be checked. Try it once more. A very long command can not be checked: make it shorter steps.";

/** What acts on that computer: words put in, and a file taken from it or put on it. Reading a tab or stopping something does not, and a tab opened with no command does not. */
const LOOKED: ReadonlySet<string> = new Set(["terminal.run", "terminal.job.start", "terminal.input", "terminal.keys", "terminal.file.get", "terminal.file.put"]);
const putsWordsIn = (step: { cap: string; input: unknown } | undefined): boolean =>
  step !== undefined && (LOOKED.has(step.cap) || (step.cap === "terminal.open" && !!(step.input as { command?: unknown } | null)?.command));

/** One answer for one call: a command asks at the door, at its tab and at its run. */
const said = new WeakMap<TermCtx, Promise<OwnWord>>();
const theirWord = (ctx: TermCtx): Promise<OwnWord> => {
  let p = said.get(ctx);
  if (!p) said.set(ctx, (p = ownWord(ctx, actorOf(ctx))));
  return p;
};

/** Did the person say yes to this very step? "ask": they did not. */
export type LookAt = (step: { thread: string; agentId: string; person: string; cap: string; input: unknown; own?: boolean }) => Promise<"go" | "stop" | "ask">;
let looker: LookAt | null = null;
export const bindLook = (f: LookAt | null): void => void (looker = f);
const steps = new WeakMap<TermCtx, { cap: string; input: unknown }>();
/** The call as it came in. */
export const noteStep = (ctx: TermCtx, cap: string, input: unknown): void => void steps.set(ctx, { cap, input });
const looks = new WeakMap<TermCtx, Promise<"go" | "stop" | "ask">>();
function look(ctx: TermCtx, own = false): Promise<"go" | "stop" | "ask"> {
  const step = steps.get(ctx);
  if (!looker || !step || ctx.thread === undefined) return Promise.resolve("ask");
  let p = looks.get(ctx);
  if (!p) looks.set(ctx, (p = looker({ thread: ctx.thread, agentId: ctx.principal.id, person: actorOf(ctx), ...step, own })));
  return p;
}

/** Nothing was done, so after the person's yes the very same call can be made again under its own key. */
function refuse(ctx: TermCtx, message: string, reason: string): never {
  try {
    raise(ctx, "permission.role_lacks_permission", message, { reason });
  } catch (e) {
    throw noEffect(e as object);
  }
}

/** Throws unless this call may act on the person's computer. `ownTab`: it only reads or stops what this same agent started there, which needs no new word. */
export async function needDevice(ctx: TermCtx, host: HostKind, ownTab = false, deviceId?: string): Promise<void> {
  if (host === "agent_computer" || isTrustedService(ctx.principal)) return;
  const owns = ownsDevice(actorOf(ctx), deviceId);
  const byPerson = isOwnPress(ctx) && ctx.byAgent === undefined;
  // the Space server's own terminal is this lock's business only where the Space runs on somebody's computer: there it is that same computer
  if (host === "space_server" && owns === "server") return;
  if (owns === "no") refuse(ctx, NOT_THEIRS, "not_your_computer");
  if (owns !== "yes" && !byPerson) refuse(ctx, UNKNOWN, "unknown_owner");
  const agentId = ctx.principal.kind === "agent" ? ctx.principal.id : ctx.byAgent;
  // before anything about who asked: their own "good morning" to an agent somebody else wrote into would still run somebody else's command
  if (agentId !== undefined && !(await onlyTheirs(ctx, agentId, actorOf(ctx)))) refuse(ctx, SHARED, "shared_agent");
  if (byPerson || ownTab) return;
  const word = await theirWord(ctx);
  // a bare yes in a chat is not the click, and neither is a reader's go
  if (word !== "no" && putsWordsIn(steps.get(ctx)) && othersHere(actorOf(ctx))) {
    if (ownerReleased(ctx, actorOf(ctx))) return;
    refuse(ctx, CLICK, "needs_click");
  }
  if (word === "yes") {
    // a card they said yes to was their look at this very call
    if (ownerReleased(ctx, actorOf(ctx)) || !putsWordsIn(steps.get(ctx))) return;
    const own = await look(ctx, true);
    if (own === "go") return;
    if (own === "stop") refuse(ctx, CHECKED, "checked");
    refuse(ctx, UNSEEN, "not_checked");
  }
  const looked = word === "maybe" ? await look(ctx) : "ask";
  if (looked === "go") return;
  if (looked === "stop") refuse(ctx, CHECKED, "checked");
  refuse(ctx, NOT_ASKED, "not_asked");
}
