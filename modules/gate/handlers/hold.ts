// Parking a call (ARCH 4.6): gate.park turns a call that authorize held into a hold row and an Approve task with the exact preview; the rules (gate.rules.*), the effective rule,
// the hold lists, and the two things the module does on its own: recover() after a crash and rejectAllOf() when a person leaves.
// gate.park is called by the invoke pipeline with the payload hash it computed; the Gate stores it with the decision id, writes both onto the task as reserved working notes
// (tasks.working_notes.set decision_id and payload_hash, once each) and sets two timers: gate.expire at the timeout and one approval.backstop notification at the backstop hour.
import { holdSeconds } from "./hold-time.ts";
import { keySends, keySendWords, SENDS_SHOWN, type KeySend } from "../../../lib/skill-key-sends.ts";
import { offerAfter } from "./offer.ts";
import { ownNameOf } from "./hold-own.ts";
import { NAMES_ITS_SITE } from "../../../lib/site-live-words.ts";
import { theirsAlone } from "./theirs.ts";
import { standsFor } from "../stands.ts";
import { matterLine } from "./matter.ts";
import { onlyChanges } from "../stands-moves.ts";
import { asWritten, rehash } from "../stands-mail.ts";
import { closedNote } from "../closed-note.ts";
const CHANGED_LATER = "This changed while it waited, so nothing was sent. Read it again, then allow it.";
import { isOutsideTrigger, readAutomationMark, triggerWords } from "../../../lib/automation-content.ts";
import { holdSentence, holdShort, holdTitle } from "../../../lib/hold-words.ts";
import { PLACE_CAPS } from "../../../lib/hold-places.ts";
import { placeOf, placeRows } from "./hold-places.ts";
import { agentChange, noAccountNamed } from "./hold-agent.ts";
import { goneName } from "./hold-gone.ts";
import { holdRows, readAsOne } from "./hold-rows.ts";
import { nameOf, readerNames } from "./reader-names.ts";
import { fewNames, givenTo, taskReaders, type TaskReaders } from "./task-readers.ts";
import { zoneOf } from "./zone-of.ts";
import { visibleText } from "../../../lib/visible-text.ts";
import { seatOf } from "../../../lib/whose-list.ts";
import type { ListedTask } from "../../../lib/whose-list.ts";
import { unnamedReceiver } from "../unnamed.ts";
import { cardBlocks, laterOf, laterWords } from "../later.ts";
import type { HoldNames } from "../../../lib/hold-words.ts";
import { outwardOf } from "../../../lib/outward.ts";
import { handleOf } from "../../../lib/person-handle.ts";
import {
  ACTS,
  APPROVER_RANK,
  RISK_RANK,
  actOf,
  allRules,
  approverFor,
  askBlocks,
  isWords,
  clean,
  cut,
  effectiveRule,
  getHold,
  holdOut,
  holdsWhere,
  insertHold,
  mayHandle,
  newHoldId,
  previewBlocks, withAbout,
  putRule,
  raise,
  rawSecretIn,
  readPolicy,
  saveHold,
  sha,
  summaryLine,
} from "../projections.ts";
import { isHostService } from "../../../lib/trust.ts";
import type { ActDef, GateCtx, Hold, PrincipalRef, RuleRow, Scope } from "../projections.ts";
import { sameCard } from "./same-card.ts";
import { dropHold } from "./approve.ts";
import { askForRest, soFar } from "./many.ts";
import { intoWaiting } from "./repeat.ts";
import type { Job } from "./many.ts";
import { erasedWith, outsideRead, refuseUselessErase } from "./erase-ask.ts";
import { refuseTakenName } from "./name-taken.ts";
import { importWords } from "./import-ask.ts";
import { tableNames } from "../../../lib/table-words.ts";

type In = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const HOUR = 3_600_000;

// ---- gate.park ----

/** The person an `asker` rule names: whom the agent acts for, else the person who asked, else the agent's owner. */
async function askerOf(ctx: GateCtx, p: PrincipalRef, actingFor: string | undefined): Promise<string | undefined> {
  if (actingFor) return actingFor;
  if (p.kind === "person") return p.id;
  if (p.kind === "agent" && ctx.call) {
    try {
      const r = (await ctx.call("access.principals.get", { principal: { kind: "agent", id: p.id } })) as {
        principal?: { owner?: unknown };
      } | null;
      const owner = r?.principal?.owner;
      if (typeof owner === "string" && owner) return owner;
    } catch {
      /* falls to the admins */
    }
  }
  return undefined;
}

/** "Started by the automation <name> (<trigger>)" for a thread that is the task thread of an Automation's outside-started Run, else "". */
async function automationStartLine(ctx: GateCtx, threadId: string): Promise<string> {
  if (!ctx.call) return "";
  // a thread the Run's agent started from there (a task, a helper, a crew job) carries the Run's mark: the line comes from it, whether or not a message since cleared it for outward acts
  const named = async (automationId: string, trigger: string): Promise<string> => {
    const name =
      (
        (await ctx.call!("automations.get", { automationId }).catch(() => null)) as {
          automation?: { name?: string };
        } | null
      )?.automation?.name ?? "an automation";
    return `Started by the automation ${name} (${triggerWords(trigger)})`;
  };
  const fromMark = async (): Promise<string> => {
    const m = readAutomationMark(
      (ctx.db.all("SELECT source FROM gate_taint WHERE thread_id = ?", threadId)[0] as { source?: string } | undefined)
        ?.source,
    );
    return m && isOutsideTrigger(m.trigger) ? named(m.automationId, m.trigger) : "";
  };
  try {
    const th = (
      (await ctx.call("threads.get", { threadId })) as { thread?: { scopeType?: string; scopeId?: string } } | null
    )?.thread;
    if (th?.scopeType !== "task" || typeof th.scopeId !== "string") return await fromMark();
    const t = (
      (await ctx.call("tasks.get", { taskId: th.scopeId })) as {
        task?: { createdBy?: string; workingNotes?: Record<string, string> };
      } | null
    )?.task;
    const automationId = t?.workingNotes?.["automation.id"],
      trigger = t?.workingNotes?.["automation.trigger"] ?? "";
    if (
      typeof automationId !== "string" ||
      t?.createdBy !== `svc_${automationId.slice(4)}` ||
      !isOutsideTrigger(trigger)
    )
      return await fromMark();
    return await named(automationId, trigger);
  } catch {
    return "";
  }
}
/** Open asks one agent may have waiting for one person (lead ruling, 3 Nov). */
export const MAX_OPEN_ASKS = 5;

/** Who a post names, by name. */
async function calledNames(ctx: GateCtx, input: unknown): Promise<string[]> {
  const mentions = (input as { mentions?: PrincipalRef[] } | null)?.mentions ?? [];
  return Promise.all(mentions.map(async (m) => visibleText(await nameOf(ctx, m, m.id), 80) + (m.kind === "agent" ? " (agent)" : "")));
}




/** The chat a routine posts in or listens to. Only a channel everyone may find is named: an invite-only name, or one that cannot be read, stays out of the question. */
async function routineChatOf(ctx: GateCtx, input: unknown): Promise<string | undefined> {
  const i = (input ?? {}) as { kind?: unknown; channelId?: unknown; watch?: { channelId?: unknown } };
  const channelId = i.kind === "watch" ? i.watch?.channelId : i.channelId;
  if (typeof channelId !== "string") return undefined;
  try {
    const r = (await ctx.call?.("channels.get", { channelId })) as { channel?: { name?: unknown; visibility?: unknown } } | null;
    const c = r?.channel;
    if (c && c.visibility !== "invite" && typeof c.name === "string") return `#${visibleText(c.name, 40)}`;
    return "a private chat";
  } catch {
    // a chat that cannot be read: the question still says there is one, and no name
    return "a private chat";
  }
}

/** The saved keys a call would give a skill, and where each would go. A new skill brings its files with it; for keys picked on a skill already there, the address is in the files the server has. */
async function skillSends(ctx: GateCtx, cap: string, input: unknown): Promise<KeySend[]> {
  const i = (input ?? {}) as { skillId?: unknown; setup?: Record<string, string>; files?: unknown };
  if (cap === "skills.save" || cap === "skills.add" || cap === "skills.mine.add") return keySends((i.files ?? {}) as Record<string, string>, {});
  if (cap !== "skills.mine.set" || typeof i.skillId !== "string" || !i.setup) return [];
  try {
    const r = (await ctx.call?.("skills.key_sends", { skillId: i.skillId, setup: i.setup })) as { sends?: KeySend[] } | null;
    return r?.sends ?? [];
  } catch {
    return []; // the plain words stand
  }
}
/** An agent's pick of keys as it is held. A read that fails makes no card. */
async function pinnedPick(ctx: GateCtx, cap: string, input: unknown): Promise<{ input: Record<string, unknown>; sends: KeySend[] } | null> {
  const i = (input ?? {}) as { skillId?: unknown; setup?: Record<string, string> };
  if (cap !== "skills.mine.set" || typeof i.skillId !== "string" || !i.setup || !ctx.call) return null;
  const r = (await ctx.call("skills.key_sends", { skillId: i.skillId, setup: i.setup })) as { sends: KeySend[]; mark?: string };
  return { input: { ...i, filesMark: r.mark ?? "" }, sends: r.sends };
}

/** The names the hold's sentence needs, read as the Space: the person a message goes to (by id or by the handle the agent was given) and the file a share names. A name that cannot be read leaves a plain word. */
export async function holdNamesOf(ctx: GateCtx, cap: string, input: unknown, asked?: string): Promise<HoldNames> {
  const out: HoldNames = {};
  const own = await ownNameOf(ctx, cap, input);
  if (own) out.own = own;
  // a person's own setting: its title, and the value now where it is one others may read (a time zone); a value that is not one short line is not shown
  if (cap === "settings.set" && asked) {
    const i = (input ?? {}) as { key?: unknown; value?: unknown };
    if (typeof i.key === "string" && ["string", "number", "boolean"].includes(typeof i.value)) {
      try {
        const g = (await ctx.call?.("settings.get", { key: i.key })) as { row?: { title?: string } } | null;
        if (g?.row?.title) out.setting = { label: visibleText(g.row.title, 40), to: visibleText(String(i.value), 60) };
        if (out.setting && i.key === "profile.timezone") {
          const p = (await ctx.call?.("settings.public_of", { personId: asked })) as { timezone?: string } | null;
          if (p?.timezone) out.setting.from = visibleText(p.timezone, 60);
        }
      } catch {
        delete out.setting; // the plain words stand
      }
    }
  }
  // a change of tables: what the tables and columns are called today, never what the agent calls them
  if (cap === "schema.apply") {
    try {
      out.tables = tableNames(await ctx.call?.("schema.describe", {}));
    } catch {
      delete out.tables; // their keys stand
    }
  }
  if (cap === "import.commit") Object.assign(out, await importWords(ctx, input));
  const erased = (input as { agentId?: unknown } | null)?.agentId;
  if (cap === "agents.delete_for_good" && typeof erased === "string") {
    const n = await nameOf(ctx, { kind: "agent", id: erased }, "");
    if (n) out.erase = n;
  }
  const sends = await skillSends(ctx, cap, input);
  if (sends.length > 0) out.sends = sends;
  const o = outwardOf(cap, input);
  // every file a mail carries, by its name
  const carried = (input as { attachments?: unknown } | null)?.attachments;
  if (o?.channel === "email" && Array.isArray(carried))
    for (const id of carried) {
      let name = String(id);
      try {
        const f = (await ctx.call?.("files.get", { fileId: id })) as { file?: { name?: string } } | null;
        if (f?.file?.name) name = visibleText(f.file.name, 120);
      } catch {
        name = String(id); // the file is still on the card, by its id until the look below reads its name
      }
      (out.attachments ??= []).push(name);
    }
  for (const r of o?.to ?? []) {
    if (r.kind !== "person" || !r.id) continue;
    if (r.id.startsWith("usr_")) {
      const n = await nameOf(ctx, { kind: "person", id: r.id }, "");
      if (n) (out.people ??= {})[r.id] = n;
      continue;
    }
    try {
      const l = (await ctx.call?.("access.principals.list", { kind: "person", status: "active", limit: 50 })) as {
        principals?: Array<{ id?: string; name?: string }>;
      } | null;
      const hit = (l?.principals ?? []).find(
        (p) =>
          typeof p.id === "string" &&
          typeof p.name === "string" &&
          (handleOf(p.name, p.id) === r.id || p.name.split(" ")[0]?.toLowerCase() === r.id!.toLowerCase()),
      );
      if (hit?.name) (out.people ??= {})[r.id] = hit.name;
    } catch {
      /* the plain word stands */
    }
  }
  // a budget card pressed Done: the goal and the exact amount, from the goal's own pending raise (the card says what the press does)
  if (cap === "tasks.transition" && typeof (input as { taskId?: unknown } | null)?.taskId === "string") {
    try {
      const r = (await ctx.call?.("goals.pending_raise", { taskId: (input as { taskId: string }).taskId })) as { goal?: string; toMicros?: number } | null;
      if (typeof r?.goal === "string" && Number.isFinite(r.toMicros)) out.raise = { goal: visibleText(r.goal, 60), toMicros: r.toMicros as number };
    } catch {
      delete out.raise; // the plain words stand
    }
  }
  // somebody taken out of the Space, or suspended: who it is, and who gets what was theirs when the plan names somebody
  if (cap === "members.remove" || cap === "members.suspend") {
    const i = (input ?? {}) as { personId?: unknown; plan?: unknown };
    const name = async (id: unknown): Promise<string> =>
      typeof id === "string" ? visibleText(await nameOf(ctx, { kind: "person", id }, ""), 40) : "";
    const who = await name(i.personId);
    if (who) out.leaver = who;
    const to = new Set((Array.isArray(i.plan) ? i.plan : []).map((s) => (s as { to?: unknown } | null)?.to).filter((x) => typeof x === "string"));
    const heirs = (await Promise.all([...to].slice(0, 12).map(name))).filter((x) => x !== "");
    if (heirs.length > 0) out.heirs = [...new Set(heirs)];
  }
  // a request an agent wants to hand on or take off somebody's list: which one it is
  if (["tasks.delegate", "tasks.delete", "tasks.archive", "tasks.transition", "tasks.snooze", "tasks.dependencies.add", "tasks.update"].includes(cap) && out.raise === undefined) {
    try {
      const r = (await ctx.call?.("tasks.get", { taskId: (input as { taskId?: unknown } | null)?.taskId })) as { task?: ListedTask & { title?: string; workingNotes?: Record<string, unknown> } } | null;
      // a budget card whose raise could not be read keeps its own words: they say it is about money
      const budget = cap === "tasks.transition" && (input as { to?: unknown }).to === "done" && r?.task?.workingNotes?.["goal.raise_to"] !== undefined;
      if (r?.task?.title && !budget) {
        out.request = visibleText(r.task.title, 80);
        const { kind, id } = seatOf(r.task);
        const holder = (kind === "person" || kind === "agent") && typeof id === "string" ? visibleText(await nameOf(ctx, { kind, id }, ""), 40) : "";
        if (holder) out.holder = holder;
      }
    } catch {
      delete out.request; // the plain words stand
    }
  }
  // a Vault key handed to someone: the key by its name (never a value) and the one who gets it
  if (cap === "vault.share" || cap === "access.share") {
    const i = (input ?? {}) as { resource?: { type?: string; id?: string }; subject?: { kind?: string; id?: string } };
    if (i.resource?.type === "vault_item" && typeof i.resource.id === "string") {
      try {
        const r = (await ctx.call?.("vault.item.get", { itemId: i.resource.id })) as {
          item?: { name?: string };
        } | null;
        if (r?.item?.name) out.key = cut(r.item.name, 60);
      } catch {
        /* the plain word stands */
      }
    }
    if ((i.subject?.kind === "person" || i.subject?.kind === "agent") && typeof i.subject.id === "string") {
      const n = await nameOf(ctx, { kind: i.subject.kind, id: i.subject.id }, "");
      if (n) out.recipient = n;
    }
  }
  // a site: its name, who can open it, the branch it builds and the names of the keys it holds (never values)
  const siteId = (input as { siteId?: unknown } | null)?.siteId;
  if (NAMES_ITS_SITE.has(cap) && typeof siteId === "string") {
    try {
      const g = (await ctx.call?.("sites.get", { siteId })) as {
        site?: { name?: string; access?: string; source?: { branch?: string; folderId?: string; fileId?: string } };
      } | null;
      const e = (await ctx.call?.("sites.env_list", { siteId })) as {
        entries?: { name?: string; vaultName?: string; kind?: string; scope?: string }[];
      } | null;
      // the Vault key's own name (never a value); a plain value is no key, and a previews-only key does not reach production
      const keys = (e?.entries ?? [])
        .filter(
          (x) => x.kind === "secret" && typeof x.vaultName === "string" && x.vaultName !== "" && x.scope !== "previews",
        )
        .map((x) => visibleText(String(x.vaultName).replace(/^#/, "").replace(/\..*$/, ""), 40));
      if (g?.site?.name)
        out.site = {
          name: visibleText(g.site.name, 60),
          ...(g.site.source?.branch ? { branch: visibleText(g.site.source.branch, 60) } : {}),
          keys: [...new Set(keys)],
          ...(g.site.access ? { access: g.site.access } : {}),
          upload: !!(g.site.source?.folderId || g.site.source?.fileId),
        };
    } catch {
      /* the plain word stands */
    }
  }
  // an action in an outside app: the connector's own title and the hosts it declares, so the person sees where the send goes (an agent may have defined the connector and its hosts itself)
  if (cap === "connectors.run") {
    const i = (input ?? {}) as { key?: unknown; action?: unknown };
    if (typeof i.key === "string" && typeof i.action === "string") {
      const g = (await ctx.call?.("connectors.get", { key: i.key }).catch(() => null)) as { connector?: { title?: unknown; domains?: unknown } } | null;
      if (g?.connector) {
        const hosts = Array.isArray(g.connector.domains)
          ? (g.connector.domains as unknown[]).filter((x): x is string => typeof x === "string").map((x) => visibleText(x, 80))
          : [];
        out.connector = {
          title: visibleText(typeof g.connector.title === "string" && g.connector.title !== "" ? g.connector.title : i.key, 60),
          action: visibleText(i.action, 60),
          hosts,
        };
      }
    }
  }
  // the Space's monthly budget: the figure it is now and the figure the change would make it (reset: the shipped default)
  if ((cap === "settings.set_space" || cap === "settings.reset_space") && (input as { key?: unknown } | null)?.key === "engine.space_budget") {
    try {
      const g = (await ctx.call?.("settings.get", { key: "engine.space_budget" })) as { row?: { value?: unknown; default?: unknown } } | null;
      const dollars = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
      const next = cap === "settings.reset_space" ? g?.row?.default : (input as { value?: unknown }).value;
      if (g?.row) out.budget = { from: dollars(g.row.value), to: dollars(next) };
    } catch {
      delete out.budget; // the plain word stands
    }
  }
  const fileId =
    typeof (input as { fileId?: unknown } | null)?.fileId === "string" ? (input as { fileId: string }).fileId : "";
  if (cap.startsWith("files.") && fileId) {
    try {
      const f = (await ctx.call?.("files.get", { fileId })) as { file?: { name?: string } } | null;
      if (f?.file?.name) out.file = cut(f.file.name, 60);
    } catch {
      /* the plain word stands */
    }
  }
  return out;
}

export async function park(ctx: GateCtx, input: In): Promise<unknown> {
  // Only the pipeline parks a call: the Gate hook calls with origin "gate" (as the Space's owner, for the Space itself), the host with svc_host, and only at the top of the call: a capability the Gate hook ran that calls gate.park nested has depth above zero and is refused. The hold names the principal, the capability and the input
  // that gate.release later runs as that principal, so a hold a caller wrote themselves would run anything as anyone (P-SEC_10).
  if (!isHostService(ctx.principal) && !(ctx.origin === "gate" && (ctx.depth ?? 0) === 0))
    raise(ctx, "permission.role_lacks_permission", "Only the server parks a call for approval.", {
      reason: "system_only",
    });
  const same = holdsWhere(ctx.db, "decision_id = ?", input.decisionId)[0];
  if (same) return clean({ holdId: same.id, taskId: same.taskId, runId: same.runId }); // the same decision parked twice is one hold
  // a mail that only points at its words is held with the words written in (stands-mail.ts)
  const written = await asWritten(ctx, input.capName, input.input);
  const writtenHash = written ? rehash(input.capName, input.capVersion, written, input.principal as PrincipalRef, input.actingFor) : null;
  // never held as it came: the card would then show other words than the ones Vyre writes out
  if (written && !writtenHash) raise(ctx, "internal.unavailable", "Approvals are not available right now.", { service: "payload_hash" });
  if (written) input = { ...input, input: written, payloadHash: writtenHash as string };
  // a pick of keys is held with the mark of the skill its card is read from, and the card says what that same read found
  const pick = await pinnedPick(ctx, input.capName, input.input);
  if (pick) {
    const hash = rehash(input.capName, input.capVersion, pick.input, input.principal as PrincipalRef, input.actingFor);
    if (!hash) raise(ctx, "internal.unavailable", "Approvals are not available right now.", { service: "payload_hash" });
    input = { ...input, input: pick.input, payloadHash: hash };
  }
  if (!ctx.call) raise(ctx, "internal.unavailable", "Approvals are not available right now.", { service: "call" });
  const principal = input.principal as PrincipalRef;
  const a = actOf(input.act);
  const policy = readPolicy(ctx.db);
  // Ask the person (docs/ask-the-person.md): the hold is the person's own call, so they and only they approve it, whatever rule the act has; nobody else's yes can run something as them.
  // Unanswered, it is dropped, never passed to a delegate. The agent that asked is named on the card, in the events and on the row.
  const ask = input.ask as { by: PrincipalRef; what: string; named?: boolean } | undefined;
  if (ask && principal.kind !== "person")
    raise(ctx, "validation.bad_input", "Only a person is asked.", { reason: "ask_not_person" });
  if (ask) {
    const at = rawSecretIn(input.input);
    if (at)
      raise(
        ctx,
        "validation.bad_input",
        `Do not send a secret in ${at}. Put it in the Vault first (vault_item_put asks the person to paste it) and pass its handle, like #Google_Client_Secret.`,
        { reason: "raw_secret", path: at },
      );
    // the flood guard (lead ruling, 3 Nov): one open ask per capability and input, and at most MAX_OPEN_ASKS open asks from one agent to one person. A repeat is the same card, not a new one.
    const open = holdsWhere(
      ctx.db,
      "state = 'held' AND asked_by IS NOT NULL AND principal_id = ?",
      principal.id,
    ).filter((h) => h.askedBy?.id === ask.by.id);
    const inputHash = await sha(input.input ?? null);
    const again = open.find((h) => h.taskId !== "" && h.capName === input.capName && h.inputHash === inputHash);
    if (again) return clean({ holdId: again.id, taskId: again.taskId, runId: again.runId });
    if (open.length >= MAX_OPEN_ASKS) {
      raise(
        ctx,
        "validation.precondition_failed",
        `You have ${MAX_OPEN_ASKS} requests waiting for ${await nameOf(ctx, principal, "the person you act for")}. Wait for an answer.`,
        { reason: "asks_waiting", waiting: open.length },
      );
    }
  }
  // a deploy a push asked for runs as a person but is not their act: its rule, and the reason on its card, are those of anything that is not a person
  const ruleFor: PrincipalRef =
    input.origin === "sites-push" && principal.kind === "person" ? { kind: "service", id: principal.id } : principal;
  const effective = effectiveRule(ctx.db, ruleFor, a.key, policy);
  const now = ctx.now();
  const asker = await askerOf(ctx, principal, input.actingFor);
  // theirs alone: the act's own rule, an ask of one person, or their own mailbox or private thing. A look that fails counts as theirs, so a doubt never lets somebody else say yes
  const later = laterOf(input.capName, input.input);
  const alone = async (cap: string, of: unknown): Promise<boolean> => asker !== undefined && theirsAlone(ctx, cap, of, asker).catch(() => true);
  const theirs = a.personOnly || ask !== undefined || input.closedWords === true || (await alone(input.capName, input.input)) || (later !== undefined && (await alone(later.cap, later.input)));
  const rule = theirs ? { ...effective, approvers: "asker", peopleOnly: true, onTimeout: "drop" as const, personOnly: true } : effective;
  // kept with the hold, so the call a yes runs knows its card warned of this (host/src/invoke.ts yesToWords)
  // the names too: a yes is for these readers, and is not carried out for more (approve.ts)
  const readers = input.closedWords === true ? await taskReaders(ctx, input.capName, input.input, input.threadId, asker).catch(() => ({ names: ["people we could not check just now"] })) : undefined;
  const kept = input.closedWords === true ? { ...rule, closedWords: true, ...(readers ? { readers: readers.names, ...(readers.openers ? { openers: readers.openers } : {}) } : {}) } : rule;
  const after = outsideRead(ctx, input.threadId) === "" ? kept : { ...kept, outside: true };
  const approver = ask ? { kind: "person" as const, id: principal.id } : approverFor(rule.approvers, asker);
  if (input.capName === "agents.delete_for_good" && approver.kind === "person") await refuseUselessErase(ctx, input.input, approver.id);
  if (principal.kind === "agent" && !ask && approver.kind === "person") await refuseTakenName(ctx, input.capName, input.input, approver.id);
  const expiresAt = now + rule.afterHours * HOUR;
  const backstopAt = now + rule.emailBackstopHours * HOUR;
  const id = newHoldId();
  const agentName = ask ? await nameOf(ctx, ask.by) : "";
  // the card belongs to the approver and is made in no agent's name: who is waiting is said beside it, for Needs you to show
  const waitingAgent = ask?.by.kind === "agent" ? ask.by.id : principal.kind === "agent" ? principal.id : undefined;
  // an agent's own hold says who wants what, from the real input; an automation's keeps the act's own words
  // an ask marked named says what the call does, by name, as the agent own hold would: only who it runs as differs
  const plain = ask?.named === true ? undefined : ask;
  const agentSays = ask?.named ? agentName : !ask && principal.kind === "agent" ? await nameOf(ctx, principal, "") : "";
  const told = later ? { capName: later.cap, input: later.input } : { capName: input.capName, input: input.input };
  const whenSaid = later ? laterWords(later, ctx.now(), approver.kind === "person" ? await zoneOf(ctx, approver.id) : undefined) : "";
  // the look at a table comes before its names are read: if it changes in between, the press finds another table than the one marked here, and does nothing
  const tableStands = input.capName === "schema.apply" ? await standsFor(ctx, input.capName, input.input, { principal, actingFor: input.actingFor }) : undefined;
  const names =
    agentSays || tableStands || Array.isArray((told.input as { attachments?: unknown } | null)?.attachments) || input.capName === "sites.deploy" || input.capName === "import.commit" || input.capName === "sites.webhook_set" || input.capName === "tasks.transition" || input.capName === "settings.set_space" || input.capName === "settings.reset_space"
      ? await holdNamesOf(ctx, told.capName, told.input, approver.kind === "person" && approver.id === asker ? asker : undefined)
      : ask && input.capName === "settings.set"
        ? await holdNamesOf(ctx, input.capName, input.input, principal.id)
        : {};
  if (pick && pick.sends.length > 0) {
    if ((keySendWords(pick.sends) ?? "").length > SENDS_SHOWN)
      raise(ctx, "validation.precondition_failed", "That would send keys to more addresses than one approval can show, so nobody was asked. Pick the keys for one tool server at a time.", { reason: "too_many_addresses" });
    names.sends = pick.sends;
  }
  // the number the press is checked against is the number the card says
  if (tableStands?.empties) names.empties = tableStands.empties;
  const routineAgent = (input.input as { agentId?: unknown } | null)?.agentId;
  if (agentSays && input.capName === "agents.routine.save" && typeof routineAgent === "string" && routineAgent !== principal.id)
    names.routineFor = await nameOf(ctx, { kind: "agent", id: routineAgent }, "another agent");
  const machineId = (input.input as { machineId?: unknown } | null)?.machineId;
  if (input.capName === "machines.set" && typeof machineId === "string") {
    const got = (await ctx.call?.("machines.list", {}).catch(() => null)) as { machines?: Array<{ machineId: string; name: string }> } | null | undefined;
    const found = got?.machines?.find((x) => x.machineId === machineId);
    if (found) names.computer = visibleText(found.name, 40);
    const pinned = (input.input as { pinAgent?: { agentId?: unknown } }).pinAgent?.agentId;
    if (typeof pinned === "string") names.computerAgent = await nameOf(ctx, { kind: "agent", id: pinned }, "an agent");
  }
  const page = input.page as { name?: string; seenBy: { kind: string; id: string }[] } | undefined;
  if (page?.name) names.page = { name: visibleText(page.name, 40), seenBy: await readerNames(ctx, page.seenBy) };
  const opens = input.opens as { name: string; seenBy: { kind: string; id: string }[] } | undefined;
  if (opens) names.opens = { name: visibleText(opens.name, 40), to: await readerNames(ctx, opens.seenBy), ...((await onlyChanges(ctx, input.capName, input.input, { principal, actingFor: input.actingFor })) ? { change: true } : {}) };
  // somebody put in or taken out of a chat, channel, group or project: a card that can not say who and where is never made
  // a Vault key has its own words
  const shared = told.capName === "access.share" ? String((told.input as { resource?: { type?: unknown } } | null)?.resource?.type) : "";
  if (agentSays && PLACE_CAPS[told.capName] && !shared.startsWith("vault_")) {
    const place = await placeOf(ctx, told.capName, told.input, approver.kind === "person" ? approver.id : asker);
    if (!place)
      raise(ctx, "validation.precondition_failed", "Vyre could not tell who or where this is about, so nobody was asked. Check the ids and try again.", { reason: "place_unknown" });
    names.place = place;
    const own = placeRows(told.capName, place);
    if (own) names.rows = own;
  }
  if (agentSays && told.capName === "agents.update") {
    const reader = approver.kind === "person" ? approver.id : asker;
    if (reader) {
      const read = (cap: string, of: Record<string, unknown>) => readAsOne(ctx, reader, cap, of);
      if (await noAccountNamed(read, told.input))
        raise(ctx, "validation.precondition_failed", "Say which account pays. Nobody was asked yet. providers.list shows the accounts: put the handle of one in accountKey.", { reason: "account_missing" });
      const agent = await agentChange(read, told.input, principal.id);
      if (agent) names.agent = agent;
    }
  }
  // a new project or task: every field of it, in names
  const rows = plain ? undefined : await holdRows(ctx, told.capName, told.input, { approver, maker: input.actingFor ?? principal.id, self: principal });
  if (rows) names.rows = rows;
  // the question about the rest of a job is not about this one thing, so it never carries its name
  if (!plain && !input.rest) {
    const gone = await goneName(ctx, told.capName, told.input, [approver, ...(asker ? [{ kind: "person", id: asker }] : [])]);
    if (gone) names.gone = gone;
  }
  const routine = input.capName === "agents.routine.save";
  if (routine) {
    names.now = ctx.now();
    const zone = approver.kind === "person" ? await zoneOf(ctx, approver.id) : undefined;
    if (zone) names.zone = zone;
    const chat = await routineChatOf(ctx, input.input);
    if (chat) names.routineChat = chat;
  }
  // the question after many deletes: it is about the rest of the job, not about this one
  const rest = input.rest as Job | undefined;
  // a routine's question carries its next three times, so it is longer than any other
  const sentence = rest
    ? cut(`${agentSays || "An agent"} wants to delete the rest in this job. ${await soFar(ctx, rest)}`, 160)
    : agentSays
    ? cut(holdSentence(agentSays, told.capName, told.input, names), routine ? 600 : names.sends ? SENDS_SHOWN + 200 : names.tables ? 1000 : names.computer ? 320 : told.capName === "members.invites.create" || names.place?.chat ? 240 : 120 - whenSaid.length) + whenSaid
    : ask && names.setting
    ? cut(holdSentence(agentName, told.capName, told.input, names), 160 - whenSaid.length) + whenSaid
    : names.site || names.raise || names.budget
      ? cut(`Approve: ${holdShort(input.capName, input.input, names)}`, 160)
      : later
        ? cut(`Approve: ${holdTitle(told.capName, told.input)}`, 160 - whenSaid.length) + whenSaid
        : "";
  const summary = plain
    ? sentence || cut(`${agentName} asks you to: ${plain.what}`, 120)
    : sentence || summaryLine(a, input.capName, input.input);
  // a turn in the task thread of an Automation's outside-started Run: the card says which Automation and what set it off, read from the task (its automation and trigger, written when the
  // Run's step made it), so a message typed in the thread never takes the line away (lead 12 Nov, pass 2, 2)
  const startedBy = typeof input.threadId === "string" ? await automationStartLine(ctx, input.threadId) : "";
  const stands = tableStands ?? (await standsFor(ctx, input.capName, input.input, { principal, actingFor: input.actingFor, approver }));
  if (stands.shut) raise(ctx, "validation.precondition_failed", "A file in this request can not be opened, so nobody was asked.", { reason: "file_closed" });
  // a file the agent may not open itself was named by its id: the look above read its name, so the list says it too
  if (names.attachments) names.attachments = names.attachments.map((n) => visibleText(stands.files.find((p) => p.fileId === n)?.name || n, 120));
  const hold: Hold = {
    id,
    act: a.key,
    capName: input.capName,
    capVersion: input.capVersion,
    input: input.input ?? null,
    inputHash: await sha(input.input ?? null),
    payloadHash: input.payloadHash,
    principal,
    decisionId: input.decisionId,
    taskId: "",
    state: "held",
    summary,
    approver,
    rule: after,
    createdAt: now,
    expiresAt,
    backstopAt,
    possiblySent: false,
  };
  hold.stands = stands.mark;
  if (input.actingFor) hold.actingFor = input.actingFor;
  if (input.runId) hold.runId = input.runId;
  if (input.threadId) hold.threadId = input.threadId;
  if (input.step) hold.step = input.step;
  if (ask) hold.askedBy = { kind: ask.by.kind, id: ask.by.id };
  // the line about somebody else writing stays beside whatever else the card has to say
  const draw = async (holdId: string, changed?: string) =>
    withAbout(
      plain
        ? askBlocks({ act: a.key, what: plain.what, agentName, capName: input.capName, input: input.input, calls: isWords(input.capName) ? await calledNames(ctx, input.input) : undefined, ...(input.closedWords === true ? { unused: input.capName === "tasks.create" && input.threadId !== undefined ? ["source"] : [], readers: readers && fewNames(readers.names), names: await givenTo(ctx, input.input) } : {}) })
        : cardBlocks(a, input.capName, input.input, undefined, holdId, names, false, input.step ? unnamedReceiver(input.input, input.capName, input.step.filled === true) : undefined),
      stands.about,
      [changed, input.note as string | undefined, input.closedWords === true ? closedNote(agentName || (await nameOf(ctx, principal)), readers?.names, input.closedFacts) : input.changed === true ? CHANGED_LATER : undefined].filter(Boolean).join("\n") || undefined,
    );
  // asked again before it was answered: the request that waits takes the new words
  const waits = rest || input.changed === true ? undefined : await intoWaiting(ctx, hold, draw);
  if (waits) return clean({ holdId: waits.id, taskId: waits.taskId, runId: waits.runId });
  // a card that has something of its own to say (facts from memory, a change) is always its own: the open one may not say it
  const waiting = rest || input.changed === true || (input.closedFacts?.length ?? 0) > 0 ? undefined : await sameCard(ctx.db, hold);
  if (waiting) return clean({ holdId: waiting.id, taskId: waiting.taskId });
  ctx.db.run("UPDATE gate_holds SET result = NULL WHERE result IS NOT NULL AND expires_at < ?", ctx.now()); // an answer nobody collected is not kept past its hold
  if (rest) askForRest(ctx, rest, id); // no wait between this and the next line
  insertHold(ctx.db, hold);
  ctx.db.run("UPDATE gate_holds SET stands = ? WHERE id = ?", stands.mark, id);

  let taskId: string;
  try {
    const r = (await ctx.call(
      "tasks.create",
      clean({
        kind: "approve",
        title: plain
          ? sentence || cut(`${agentName} asks: ${plain.what}`, 120)
          : sentence || `Approve: ${holdTitle(input.capName, input.input, a.title)}`,
        summary,
        why: ask
          ? "Only you can do this here. Allow runs it as you, once, exactly as shown."
          : input.capName === "agents.delete_for_good"
            ? [startedBy ? `${startedBy}.` : outsideRead(ctx, input.threadId), erasedWith(names.erase)].filter(Boolean).join(" ")
            : startedBy
              ? `${startedBy}. ${rule.reason}`
              : rest
                ? "Approve lets it delete the rest of this job without asking again. All of it can be put back from the Trash."
                : rule.reason,
        assigned: approver,
        blocks: await draw(id),
        source: { kind: "gate", id },
        // made with the card, never after it: Needs you opens the chat the act was asked in, and person_only refuses any reassigning (tasks.assign, delegate, escalate)
        notes: theirs || input.threadId || waitingAgent ? clean({ "gate.person_only": theirs ? "1" : undefined, "gate.asked_in": input.threadId ? String(input.threadId) : undefined, "gate.asked_by": waitingAgent }) : undefined,
        expiresAt,
        idempotencyKey: `gate:${id}`,
      }),
    )) as { task: { id: string } };
    taskId = r.task.id;
    await ctx.call("tasks.working_notes.set", { taskId, key: "decision_id", value: input.decisionId });
    await ctx.call("tasks.working_notes.set", { taskId, key: "payload_hash", value: input.payloadHash });
  } catch (e) {
    ctx.db.run("DELETE FROM gate_holds WHERE id = ?", id);
    throw e;
  }
  hold.taskId = taskId;

  if (input.runId) {
    try {
      await ctx.call("runs.mark_waiting", { runId: input.runId, reason: "approval", taskId });
    } catch {
      /* the Run shows Waiting when it can; the hold stands either way */
    }
  }
  if (ctx.schedule) {
    try {
      hold.expireSchedule = await ctx.schedule(expiresAt, "gate.expire", { holdId: id }, { system: true });
    } catch {
      ctx.log?.warn("gate.timer_failed", { holdId: id, which: "expire" });
    }
    if (approver.kind === "person" && backstopAt < expiresAt) {
      try {
        hold.backstopSchedule = await ctx.schedule(backstopAt, "notifications.send", {
          to: approver.id,
          kind: "approval.backstop",
          subject: { type: "task", id: taskId },
          title: summary,
          collapseKey: `approval.backstop:${taskId}`,
        }, { system: true });
      } catch {
        ctx.log?.warn("gate.timer_failed", { holdId: id, which: "backstop" });
      }
    }
  }
  saveHold(ctx.db, hold);

  ctx.emit(
    "gate.requested",
    `task/${taskId}`,
    clean({
      holdId: id,
      act: a.key,
      capName: input.capName,
      taskId,
      principal,
      actingFor: input.actingFor,
      runId: input.runId,
      expiresAt,
      askedBy: hold.askedBy,
    }),
    { vis: "participants" },
  );
  return clean({ holdId: id, taskId, runId: input.runId });
}

// ---- reads ----

export async function effectiveRuleOf(ctx: GateCtx, input: In): Promise<unknown> {
  const e = effectiveRule(ctx.db, input.principal as PrincipalRef, input.act, undefined, input.adminOnly === true);
  return {
    hold: e.hold,
    adminRule: e.adminRule,
    reason: e.reason,
    approvers: e.approvers,
    peopleOnly: e.peopleOnly,
    afterHours: e.afterHours,
    onTimeout: e.onTimeout,
    sources: e.sources,
  };
}

export async function actsList(_ctx: GateCtx, _input: In): Promise<unknown> {
  return {
    acts: ACTS.map((a) => ({
      key: a.key,
      title: a.title,
      risk: a.risk,
      humanToo: a.humanToo,
      peopleOnly: a.agentOkFor === undefined || RISK_RANK[a.agentOkFor] < RISK_RANK[a.risk],
    })),
  };
}

function page<T>(all: readonly T[], cursor?: string, limit?: number): { rows: T[]; next?: string; total: number } {
  const lim = Math.min(500, Math.max(1, limit ?? 50));
  const start = cursor && /^\d+$/.test(cursor) ? Number(cursor) : 0;
  const rows = all.slice(start, start + lim);
  const res: { rows: T[]; next?: string; total: number } = { rows, total: all.length };
  if (start + rows.length < all.length) res.next = String(start + rows.length);
  return res;
}

export async function holdsList(ctx: GateCtx, input: In): Promise<unknown> {
  // a hold is written before its Approve task is made (a retry of the same decision then finds it), so for that moment it has no task: it is not a hold anyone can act on yet, and its empty taskId is not a valid id
  const all = holdsWhere(ctx.db).filter(
    (h) =>
      h.taskId !== "" &&
      (!input.states || (input.states as string[]).includes(h.state)) &&
      (!input.act || h.act === input.act) &&
      (!input.runId || h.runId === input.runId) &&
      mayHandle(ctx, h),
  );
  const p = page(all, input.cursor, input.limit);
  const reader = ctx.actingFor ?? ctx.principal.id;
  return clean({ holds: p.rows.map((h) => ({ ...holdOut(h), holdSeconds: holdSeconds(ctx, reader, h.capName, h.act) })), next: p.next, total: p.total });
}

/** System: the answer of an approved call, handed to the engine once and cleared. A hold past its expiry keeps nothing. */
export async function resultTake(ctx: GateCtx, input: In): Promise<unknown> {
  if (!isHostService(ctx.principal))
    raise(ctx, "permission.role_lacks_permission", "Only the server reads this.", { reason: "system_only" });
  const h = getHold(ctx, input.holdId);
  const result = ctx.now() <= h.expiresAt ? h.result : undefined;
  if (h.result !== undefined) ctx.db.run("UPDATE gate_holds SET result = NULL WHERE id = ?", h.id);
  return result === undefined ? { found: false } : { found: true, result };
}

/** System: the chat a held call came from, so the server can wake the agent there. The notes of an answer do not carry it (approve.ts payloadOf). */
export async function holdsChat(ctx: GateCtx, input: In): Promise<unknown> {
  if (!isHostService(ctx.principal))
    raise(ctx, "permission.role_lacks_permission", "Only the server reads this.", { reason: "system_only" });
  return clean({ threadId: getHold(ctx, input.holdId).threadId });
}

export async function holdsGet(ctx: GateCtx, input: In): Promise<unknown> {
  const h = getHold(ctx, input.holdId);
  if (h.taskId === "" || !mayHandle(ctx, h)) raise(ctx, "permission.not_found", "That hold is not available.");
  const offer = offerAfter(ctx, h);
  return { hold: { ...holdOut(h), holdSeconds: holdSeconds(ctx, ctx.actingFor ?? ctx.principal.id, h.capName, h.act) }, ...(offer ? { offer } : {}) };
}

// ---- rules ----

function ruleOut(
  r: RuleRow | undefined,
  a: ActDef,
  scope: Scope,
  agentId: string,
  ctx: GateCtx,
): Record<string, unknown> {
  const policy = readPolicy(ctx.db);
  const okFor = r?.agentOkFor ?? a.agentOkFor;
  return clean({
    act: a.key,
    mode: r?.mode ?? "hold",
    approvers: r?.approvers ?? a.approvers,
    peopleOnly: okFor === undefined || RISK_RANK[okFor] < RISK_RANK[a.risk],
    agentOkFor: okFor,
    afterHours: r?.afterHours ?? policy.timeoutHours,
    onTimeout: r?.onTimeout ?? a.onTimeout,
    escalateTo: r?.escalateTo ?? a.escalateTo,
    emailBackstopHours: Math.min(policy.emailBackstopHours, a.emailBackstopHours),
    scope,
    agentId: agentId || undefined,
  });
}

export async function rulesList(ctx: GateCtx, input: In): Promise<unknown> {
  const rules: Record<string, unknown>[] = [];
  const stored = allRules(ctx.db);
  if (input.scope === undefined || input.scope === "space") {
    for (const a of ACTS)
      rules.push(
        ruleOut(
          stored.find((r) => r.act === a.key && r.scope === "space"),
          a,
          "space",
          "",
          ctx,
        ),
      ); // the defaults show too
  }
  for (const r of stored) {
    if (r.scope === "space" || (input.scope !== undefined && r.scope !== input.scope)) continue;
    if (input.agentId !== undefined && r.agentId !== input.agentId) continue;
    rules.push(ruleOut(r, actOf(r.act), r.scope, r.agentId, ctx));
  }
  return { rules };
}

const APPROVERS = /^(owner|asker|role:[a-z0-9_-]+)$/;

export async function rulesSet(ctx: GateCtx, input: In): Promise<unknown> {
  // the rules of the Gate are a person's to set (D7-4); the host may write them as the Space (a default, a migration), an agent and an outside actor never
  if (ctx.principal.kind !== "person" && !isHostService(ctx.principal))
    raise(ctx, "permission.role_lacks_permission", "Only a person changes when approval is asked for.", { reason: "people_only" });
  const a = actOf(input.act);
  const scope = input.scope as Scope;
  const agentId = (input.agentId as string | undefined) ?? "";
  if (scope === "agent" && !agentId)
    raise(ctx, "validation.precondition_failed", "An agent rule names the agent.", { reason: "agent_required" });
  if (scope !== "agent" && agentId)
    raise(ctx, "validation.precondition_failed", "Only an agent rule names an agent.", { reason: "agent_not_allowed" });
  if (scope === "floor" && input.mode === "allow")
    raise(
      ctx,
      "validation.precondition_failed",
      "The owner floor only asks. To let something through, change the Space rule.",
      { reason: "floor_holds_only" },
    );
  if (input.approvers !== undefined && !APPROVERS.test(input.approvers))
    raise(ctx, "validation.precondition_failed", "Approvers are owner, asker or role:<name>.", {
      reason: "bad_approvers",
    });
  if (a.alwaysStops && (input.mode === "allow" || input.agentOkFor !== undefined || input.approvers === "asker"))
    raise(
      ctx,
      "validation.precondition_failed",
      "A company connection or a sign-in change always waits for a person with the right role.",
      { reason: "always_stops" },
    );
  if (
    a.personOnly &&
    (input.approvers !== undefined || input.escalateTo !== undefined || input.onTimeout !== undefined)
  )
    raise(
      ctx,
      "validation.precondition_failed",
      "This is decided by the person it is asked of, and by nobody else. Who approves and what happens on a timeout are not changeable.",
      { reason: "person_only" },
    );

  // a rule can never loosen the strictest level: below the Space, it can only tighten what the Space says
  if (scope !== "space") {
    const policy = readPolicy(ctx.db);
    const space = allRules(ctx.db).find((r) => r.act === a.key && r.scope === "space");
    const base = {
      mode: space?.mode ?? "hold",
      approvers: space?.approvers ?? a.approvers,
      afterHours: space?.afterHours ?? policy.timeoutHours,
      onTimeout: space?.onTimeout ?? a.onTimeout,
      agentOkFor: space?.agentOkFor ?? a.agentOkFor,
    };
    const loosens = (what: string): never =>
      raise(
        ctx,
        "validation.precondition_failed",
        `That would loosen the Space rule (${what}). Rules below the Space can only tighten it.`,
        { reason: "would_loosen", what },
      );
    if (input.mode === "allow" && base.mode === "hold") loosens("mode");
    if (input.approvers !== undefined && APPROVER_RANK(input.approvers) < APPROVER_RANK(base.approvers))
      loosens("approvers");
    if (input.afterHours !== undefined && input.afterHours > base.afterHours) loosens("afterHours");
    if (input.onTimeout === "escalate" && base.onTimeout === "drop") loosens("onTimeout");
    if (
      input.agentOkFor !== undefined &&
      (base.agentOkFor === undefined ||
        RISK_RANK[input.agentOkFor as keyof typeof RISK_RANK] > RISK_RANK[base.agentOkFor])
    )
      loosens("agentOkFor");
  }
  const row: RuleRow = { act: a.key, scope, agentId, mode: input.mode, updatedAt: ctx.now() };
  if (input.approvers !== undefined) row.approvers = input.approvers;
  if (input.agentOkFor !== undefined) row.agentOkFor = input.agentOkFor;
  if (input.afterHours !== undefined) row.afterHours = input.afterHours;
  if (input.onTimeout !== undefined) row.onTimeout = input.onTimeout;
  if (input.escalateTo !== undefined) row.escalateTo = input.escalateTo;
  putRule(ctx.db, row);
  ctx.emit(
    "gate.rule_changed",
    `entity/${a.key}`,
    clean({ act: a.key, scope, agentId: agentId || undefined, by: ctx.principal.id }),
  );
  return { rule: ruleOut(row, a, scope, agentId, ctx) };
}

// ---- crash recovery and member removal ----

/** The names on the card of a hold that is asked again. */
async function namesAgain(ctx: GateCtx, h: Hold): Promise<HoldNames> {
  const { cap, input } = laterOf(h.capName, h.input) ?? { cap: h.capName, input: h.input };
  const names = h.principal.kind === "agent" ? await holdNamesOf(ctx, cap, input) : {};
  const rows = await holdRows(ctx, cap, input, { approver: h.approver, maker: h.actingFor ?? h.principal.id, self: h.principal });
  return rows ? { ...names, rows } : names;
}

/** The line a card is titled with names who it goes to, so it is written again when that changes. Undefined where the title names nobody (not an agent's own send): it stays. */
export async function titleAgain(ctx: GateCtx, h: Hold, input: unknown, files: { fileId: string; name?: string }[] = []): Promise<string | undefined> {
  if (h.principal.kind !== "agent" || h.askedBy) return undefined;
  const later = laterOf(h.capName, input);
  const told = later ?? { cap: h.capName, input };
  const names = await holdNamesOf(ctx, told.cap, told.input);
  if (names.attachments) names.attachments = names.attachments.map((n) => visibleText(files.find((p) => p.fileId === n)?.name || n, 120));
  const whenSaid = later ? laterWords(later, ctx.now(), h.approver.kind === "person" ? await zoneOf(ctx, h.approver.id) : undefined) : "";
  // whoever edits may not see the agent: its name is then unknown, and the old title stays
  const name = await nameOf(ctx, h.principal, "");
  if (!name) return undefined;
  const sentence = holdSentence(name, told.cap, told.input, names);
  return sentence === "" ? undefined : cut(sentence, 120 - whenSaid.length) + whenSaid;
}

/** At boot: a hold whose approved call was running when the process died goes back to held and is marked possibly sent, so the approver checks before sending it again. */
export async function recover(ctx: Pick<GateCtx, "db" | "now" | "call">): Promise<string[]> {
  const stuck = holdsWhere(ctx.db, "state = 'held' AND sending_at IS NOT NULL");
  for (const h of stuck) {
    delete h.sendingAt;
    h.possiblySent = true;
    h.error = "Interrupted while sending. It may have gone out. Check before sending it again.";
    saveHold(ctx.db, h);
    if (ctx.call && h.taskId) {
      try {
        await ctx.call("tasks.working_notes.set", {
          taskId: h.taskId,
          key: "possibly_sent",
          value: "This may already have been sent. Check before approving again.",
        });
        // the card itself says it: the person who approves reads the card, not the notes. An ask made to a person has a card of its own kind, which stays as it is
        if (!h.askedBy)
          await ctx.call("tasks.held_revise", {
            taskId: h.taskId,
            blocks: withAbout(
              cardBlocks(
                actOf(h.act),
                h.capName,
                h.input,
                undefined,
                h.id,
                await namesAgain(ctx as GateCtx, h),
                true,
                h.step ? unnamedReceiver(h.input, h.capName, h.step.filled === true) : undefined,
              ),
              // what the act stands on stays on the card; a read that fails at boot must not cost the warning
              await standsFor(ctx as GateCtx, h.capName, h.input, h).then((s) => s.about, () => []),
              await matterLine(ctx as GateCtx, h),
            ),
            payloadHash: h.payloadHash,
          });
      } catch {
        /* the hold row carries the mark, and a card that is gone must not stop the start */
      }
    }
  }
  return stuck.map((h) => h.id);
}

/** A person was removed: everything they asked the Gate to send is dropped, never sent. */
export async function rejectAllOf(ctx: GateCtx, person: string, reason: string): Promise<string[]> {
  ctx.db.run("DELETE FROM gate_grants WHERE person = ? AND kind IN ('turn', 'always')", person); // what they asked for and allowed goes with them; an automation's permission stays with the automation
  const mine = holdsWhere(ctx.db, "state = 'held' AND (principal_id = ? OR acting_for = ?)", person, person);
  const done: string[] = [];
  for (const h of mine) {
    if (h.sendingAt !== undefined) continue; // mid-send: recover() sorts it out
    await dropHold(ctx, h, reason);
    done.push(h.id);
  }
  return done;
}
