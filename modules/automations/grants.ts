// What an automation asks the Gate to hold after a press: the outward steps of its definition, each with its act and the targets it names (chat design, hole 1). The Gate decides who may write them:
// this file says what the steps are, and calls after every definition change, so a save by anyone but a person leaves the automation with no grant.
import { asksFirst } from "../../lib/ask-first.ts";
import { definitionHash, namedTargetsOf, targetIsComputed } from "../../lib/grants.ts";
import { unknownFields } from "../../lib/step-fields.ts";
import { registry } from "../../generated/registry.ts";
import { answeredBy, notePress, sameStep, versionWritten, writerOf } from "./authors.ts";
import { fedBy } from "./pieces.ts";
import type { StepAuthor } from "./authors.ts";
import { allAutomations } from "./projections.ts";
import { isHostService, isPersonPress } from "../../lib/trust.ts";
import type { AutoCtx, Automation, Definition, Node } from "./projections.ts";

const STEPS = new Map(
  (registry.steps as unknown as { key: string; effects?: string; cap?: string; gateAct?: string }[]).map((s) => [s.key, s] as const),
);
const CAPS = new Map(
  (registry.capabilities as unknown as { name: string; gate?: { act?: string } }[]).map((c) => [c.name, c] as const),
);

/** The Gate act of a step, when it has an outward one. A mail step that only drafts has none, and neither has an HTTP step of a person that only reads: the Gate asks about an agent's (automations.agents_web_read). */
function actOf(n: Node, person: boolean): string | undefined {
  if (n.key === "code") return Array.isArray(n.input?.["hosts"]) && n.input["hosts"].length > 0 ? "send" : undefined; // the sandbox opens to the hosts a code step names
  const s = STEPS.get(n.key);
  if (!s || s.effects !== "outward" || !s.cap) return undefined;
  if (person && n.key === "http_request" && /^(GET|HEAD)$/i.test(String(n.input?.["method"] ?? "GET"))) return undefined;
  if (n.key === "send_email" && n.input?.["draftOnly"] === true) return undefined;
  const act = CAPS.get(s.cap)?.gate?.act;
  return act && act !== "none" ? act : undefined;
}

export interface StepGrant {
  stepId: string;
  act: string;
  targets: string[];
  computed: boolean;
  changed: boolean;
  /** a person wrote it, whoever saved it now, and it takes nothing from what an agent's step answers: only such a step may reach a receiver it works out while it runs */
  person: boolean;
  /** it has a field Vyre does not know, or a receiver it cannot read in full */
  unknown: boolean;
}

/** A step the server itself wrote counts as a person's, as its press does at the Gate. A step nobody kept a writer for does not. */
const isPersons = (w: StepAuthor | undefined): boolean => w !== undefined && (w.person || isHostService({ kind: "service", id: w.by }));
export const byPerson = (authors: readonly StepAuthor[], stepId: string): boolean => isPersons(writerOf(authors, stepId));

/**
 * Is all of it a person's: every step, the order they run in, and everything that starts it? One step hands its values to the next, and the start brings them in, so one part of an agent is enough for no.
 * A person who only turned it on wrote none of it. A row nobody kept is nobody's.
 */
export const allPersons = (authors: readonly StepAuthor[], def: Definition): boolean =>
  def.nodes.every((n) => byPerson(authors, n.id) && !writerOf(authors, n.id)?.answer) &&
  (["start", "order"] as const).every((part) => isPersons(authors.find((x) => x.whole === part)));

/** The outward steps of a definition. `changed` says this save brought the step in; everything is new when there was nothing before. `wrote` says whether a person wrote a step. */
export function outwardSteps(def: Definition, before: Definition | undefined, wrote: (stepId: string) => boolean): StepGrant[] {
  const was = new Map((before?.nodes ?? []).map((n) => [n.id, n] as const));
  const out: StepGrant[] = [];
  for (const n of def.nodes) {
    const act = actOf(n, wrote(n.id));
    if (act !== undefined)
      out.push({
        stepId: n.id,
        act,
        targets: namedTargetsOf(n.input),
        computed: targetIsComputed(n.input),
        changed: !sameStep(n, was.get(n.id)),
        person: wrote(n.id),
        unknown: unknownFields(n.input, n.key === "code" ? "automations.code_reach" : STEPS.get(n.key)?.cap, true).length > 0,
      });
  }
  return out;
}

export interface Named {
  stepId: string;
  resource: { type: "mailbox" | "number"; id: string };
}

/** What the send steps of a definition send from, when the step names it. A draft sends nothing. A template names nothing yet, and validation says so. */
export function sendersOf(def: Definition): Named[] {
  const out: Named[] = [];
  for (const n of def.nodes) {
    const input = n.input ?? {};
    const mailbox = input["mailboxId"],
      number = input["numberId"];
    if (
      n.key === "send_email" &&
      input["draftOnly"] !== true &&
      typeof mailbox === "string" &&
      /^mbx_[a-z0-9]+$/.test(mailbox)
    )
      out.push({ stepId: n.id, resource: { type: "mailbox", id: mailbox } });
    if (n.key === "send_sms" && typeof number === "string" && /^num_[a-z0-9]+$/.test(number))
      out.push({ stepId: n.id, resource: { type: "number", id: number } });
  }
  return out;
}

/** A web request, and a chat post that asks first, read the company's own settings on their way out, as a send does. */
function readsCompany(n: Node): boolean {
  if (n.key === "http_request") return true;
  const act = STEPS.get(n.key)?.gateAct;
  return act === "post" && asksFirst(n.askBeforeSending, act);
}

export interface PostStep {
  stepId: string;
  /** the open channel it posts in; null: a closed channel, a chat that is no channel, or one this person cannot see or post in */
  channelId: string | null;
}

/** Where the post steps of a definition post, asked as the person who presses: a step in a thread posts in the channel the thread hangs in. A place worked out while it runs is not known here and is left out. */
export async function postsOf(ctx: AutoCtx, def: Definition): Promise<PostStep[]> {
  const ask = async <T>(cap: string, input: object): Promise<T | undefined> => {
    try {
      return (await ctx.call!(cap, input)) as T;
    } catch {
      return undefined; // not theirs to see, or gone: it is no channel this person can give
    }
  };
  const channelOf = async (threadId: string): Promise<string | undefined> => {
    let at: string | undefined = threadId;
    for (let up = 0; up < 8 && at !== undefined; up++) {
      const t: { channelId?: string; parentThreadId?: string } | undefined = (
        await ask<{ thread?: { channelId?: string; parentThreadId?: string } }>("threads.get", { threadId: at })
      )?.thread;
      if (t?.channelId !== undefined) return t.channelId;
      at = t?.parentThreadId;
    }
    return undefined;
  };
  // the most it can be given is what this person may do there (access.automation_senders asks the same)
  const mayPost = (id: string) => ctx.mayAll?.([ctx.principal.id], { perm: null, level: "use" }, { type: "channel", id }) === true;
  const out: PostStep[] = [];
  for (const n of def.nodes) {
    if (n.key !== "post_message") continue;
    const { threadId, channelId } = n.input ?? {};
    const named = typeof threadId === "string" && threadId !== "" ? threadId : channelId;
    if (typeof named !== "string" || !/^(thr|chn)_[A-Za-z0-9_]+$/.test(named)) continue;
    const id = named === threadId ? await channelOf(named) : named;
    const channel =
      id === undefined
        ? undefined
        : (await ask<{ channel?: { visibility?: string; archived?: boolean } }>("channels.get", { channelId: id }))?.channel;
    out.push({ stepId: n.id, channelId: id !== undefined && channel?.visibility === "public" && !channel.archived && mayPost(id) ? id : null });
  }
  return out;
}

/**
 * A Space Automation runs as its own service, which holds nothing. A person's press gives it the senders its steps name: Turn on gives all of them, a save gives what that person just wrote, the same rule the Gate
 * rows follow (targetsAfter in modules/gate/handlers/grants.ts). An agent's save gives nothing: the steps it wrote hold no sender until a person presses Turn on. A Personal Automation runs as its owner, on the
 * owner's own access. The channels its post steps name are given only while it is on: off, deleted or changed by an agent, the host takes them back (host/src/gateway/automation-posts.ts).
 */
export async function shareSenders(
  ctx: AutoCtx,
  a: Automation,
  press: "save" | "on",
  before?: Definition,
): Promise<void> {
  if (a.kind !== "space" || !isPersonPress(ctx) || !ctx.call) return;
  const all = sendersOf(a.definition);
  const was = new Map((before?.nodes ?? []).map((n) => [n.id, n] as const));
  const written = new Set(a.definition.nodes.filter((n) => !sameStep(n, was.get(n.id))).map((n) => n.id));
  const theirs = (stepId: string) => press === "on" || written.has(stepId);
  const give = all.filter((s) => theirs(s.stepId));
  // sight of the company itself, for the steps that need it and name no sender
  const company = (nodes: Node[]) => (nodes.some(readsCompany) ? [{ type: "space" as const, id: ctx.space }] : []);
  const posts = a.status === "on" || a.status === "paused" ? await postsOf(ctx, a.definition) : [];
  const channels = (steps: PostStep[]) => [
    ...new Map(steps.flatMap((s) => (s.channelId === null ? [] : [[s.channelId, { type: "channel" as const, id: s.channelId }]]))).values(),
  ];
  try {
    await ctx.call("access.automation_senders", {
      automationId: a.id,
      give: [...give.map((s) => s.resource), ...channels(posts.filter((s) => theirs(s.stepId))), ...company(a.definition.nodes.filter((n) => theirs(n.id)))],
      keep: [...all.map((s) => s.resource), ...channels(posts), ...company(a.definition.nodes)],
    });
  } catch (e) {
    ctx.log?.warn("automation senders were not shared", {
      automationId: a.id,
      error: e instanceof Error ? e.message : String(e),
    });
  }
}

/**
 * Tell the Gate the automation's definition as it stands. The Gate writes rows only for a person's press and clears them for anyone else. A failure leaves nothing to spend: the hash no longer matches, so
 * the next Run holds rather than sends.
 */
export async function regrant(ctx: AutoCtx, a: Automation, press: "save" | "on", before?: Definition): Promise<void> {
  if (!ctx.call) return;
  // an agent turning an Automation on is not a person's press and must not clear the standing approvals a person gave it: only a person's press (or the host) sets them
  if (press === "on" && !isPersonPress(ctx) && !isHostService(ctx.principal)) {
    await shareSenders(ctx, a, press, before);
    return;
  }
  if (isPersonPress(ctx)) notePress(ctx.db, a.id, a, press, ctx.principal.id, before);
  const authors = versionWritten(ctx.db, a.id, a.version)[0]?.authors ?? [];
  // a person's step that sends to what an agent's step answers sends where the agent says
  const fed = fedBy(a.definition, (n) => answeredBy(writerOf(authors, n.id), n));
  try {
    await ctx.call("gate.grants.set", {
      automationId: a.id,
      defHash: await definitionHash(a.definition),
      press,
      steps: outwardSteps(a.definition, press === "on" ? a.definition : before, (stepId) => byPerson(authors, stepId) && !fed.has(stepId)),
    });
  } catch (e) {
    ctx.log?.warn("automation grants were not written", {
      automationId: a.id,
      error: e instanceof Error ? e.message : String(e),
    });
  }
  await shareSenders(ctx, a, press, before);
}

const BACKFILLED = "automations.grants_backfilled";

/**
 * Automations saved before grants existed hold none, so every one of them would stop at its next send. A person wrote the ones whose latest version a person saved: they get their rows once, as the save would
 * have written them. The latest version an agent saved gets nothing: that is the hole this closes. The server writes these, not a press, because the press happened before the row could be kept.
 */
export async function backfillGrants(ctx: AutoCtx): Promise<number> {
  if (ctx.db.all("SELECT 1 AS x FROM automations_policy WHERE policy_key = ?", BACKFILLED).length > 0 || !ctx.call)
    return 0;
  let done = 0;
  for (const a of allAutomations(ctx.db)) {
    const by = (
      ctx.db.all("SELECT by_who FROM automations_versions WHERE automation_id = ? AND n = ?", a.id, a.version) as {
        by_who?: unknown;
      }[]
    )[0]?.by_who;
    if (typeof by !== "string" || !by.startsWith("usr_")) continue;
    const authors = versionWritten(ctx.db, a.id, a.version)[0]?.authors ?? [];
    await ctx.call("gate.grants.set", {
      automationId: a.id,
      defHash: await definitionHash(a.definition),
      press: "save",
      // a person saved this version. Where the writer of each step was kept, it decides: a person who only accepted an agent's step did not write it. Older than that, the saver is all there is
      steps: outwardSteps(a.definition, undefined, authors.length === 0 ? () => true : (stepId) => byPerson(authors, stepId)),
    });
    done += 1;
  }
  ctx.db.run("INSERT OR REPLACE INTO automations_policy (policy_key, policy_value) VALUES (?, ?)", BACKFILLED, "true");
  return done;
}
