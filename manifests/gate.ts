// gate (lane L6): one approval model for every outward or risky act (spec 2.14, 4.4; architecture 4.6).
// Declares the Gate act kinds. `invoke` calls gate.park when authorize returns hold; approving a task calls gate.release.
// DECISION: all ten acts send on approve through `gate.release`, which re-invokes the parked capability with an approval token bound to the payload hash.
// DECISION: timeouts, approvers and humanToo follow spec 2.14. Defaults (24 h, escalate, 4 h email backstop) apply to every act; Policies override them per act.
// DECISION: Gate events use retention 'audit'. gate.release and gate.park are system capabilities (no tool); approving goes through tasks.act.
import { defineManifest, ev, gateAct, read, screen, setting, t, write } from "../packages/contracts/src/index.ts";
import { id, pageIn, pageOut, principalRef, risk } from "./_common.ts";

const agentLine = t.obj({ act: t.str(), title: t.str(), asks: t.bool(), locked: t.opt(t.str()), until: t.opt(t.ts()), still: t.opt(t.str()) });
const actKey = t.enm(
  "send",
  "post",
  "pay",
  "delete",
  "transfer",
  "enroll_node",
  "connection_change",
  "push_protected",
  "secret_export",
  "site_promote",
  "deploy",
  "signature_send",
  "spend_raise",
  "signin_change",
  "admit",
  "authority",
  "access",
  "install",
  "approve",
  "github_approval",
  "agent_erase",
);
const leftWhat = t.enm("refused", "answer", "command");
const holdState = t.enm("held", "approved", "denied", "expired");
const approverRule = t.str({ description: "role:<name>, owner or asker", examples: ["role:admin"] });
const ruleRow = t.obj({
  act: actKey,
  mode: t.enm("hold", "allow"),
  approvers: approverRule,
  peopleOnly: t.bool(),
  agentOkFor: t.opt(risk),
  afterHours: t.int({ minimum: 1 }),
  onTimeout: t.enm("drop", "escalate"),
  escalateTo: t.enm("delegate", "role"),
  emailBackstopHours: t.int({ minimum: 1 }),
  scope: t.enm("space", "floor", "agent"),
  agentId: t.opt(id.agent),
});
const holdRow = t.obj({
  id: t.id("hld"),
  heldId: t.opt(t.str({ description: "The held item the call lets go (a Chrome send names the page action it releases), so a panel can tie the hold to its card" })),
  act: actKey,
  capName: t.str({ examples: ["mail.send"] }),
  taskId: id.task,
  runId: t.opt(id.run),
  principal: principalRef,
  actingFor: t.opt(t.str()),
  state: holdState,
  payloadHash: t.str(),
  createdAt: t.ts(),
  expiresAt: t.ts(),
  askedBy: t.opt(principalRef),
  threadId: t.opt(t.str()),
  ended: t.opt(t.enm("yes", "no", "not_needed")),
  endedWhy: t.opt(t.str({ description: "Why nobody had to answer it any more: the quiet line the chat shows" })),
  group: t.opt(t.str({ description: "Asks with the same word may show as one card. Absent: a card of its own" })),
  holdSeconds: t.opt(t.int({ minimum: 3, description: "How long the reader holds this ask before it counts as a yes; set on holds.list and holds.get" })),
});
const holdId = t.id("hld");
/** What a held call was, recorded at hold time: the capability, the agent that made it and the person it acted for. Not the chat: who gets the note may not be in it (gate.holds.chat, for the server). */
const heldFrom = {
  capName: t.opt(t.str()),
  agentId: t.opt(t.str()),
  actingFor: t.opt(t.str()),
};
const stepRef = t.obj({ automationId: id.automation, nodeId: t.str(), defHash: t.str(), ask: t.opt(t.bool()), byPerson: t.opt(t.bool()), filled: t.opt(t.bool()), chosen: t.opt(t.obj({ agentId: t.opt(t.str()), person: t.opt(t.str()), threadId: t.opt(t.str()), wroteOnly: t.opt(t.bool()) })), wrote: t.opt(t.obj({ agentId: t.opt(t.str()), person: t.opt(t.str()), threadId: t.opt(t.str()), wroteOnly: t.opt(t.bool()) })), once: t.opt(t.str()) });
const allowRow = t.obj({
  id: t.str(),
  kind: t.enm("standing", "always", "goal"),
  act: actKey,
  target: t.str(),
  agentId: t.opt(id.agent),
  threadId: t.opt(id.thread),
  projectId: t.opt(id.project),
  automationId: t.opt(id.automation),
  stepId: t.opt(t.str()),
  goalId: t.opt(id.goal),
  expiresAt: t.opt(t.ts()),
  broad: t.opt(t.bool()),
});
const grantRow = t.obj({ id: t.str(), act: actKey, target: t.str(), stepId: t.opt(t.str()) });

export default defineManifest({
  id: "gate",
  title: "Gate",
  owner: "L6",
  gateActs: [
    gateAct("send", "Send a message", "medium", "doc_excerpt", {
      approvers: { default: "asker", peopleOnly: true, agentOkFor: "low" },
    }),
    gateAct("post", "Post publicly", "medium", "doc_excerpt", {
      approvers: { default: "asker", peopleOnly: true, agentOkFor: "low" },
    }),
    gateAct("pay", "Send money or submit a card", "high", "table", {
      approvers: { default: "owner", peopleOnly: true },
    }),
    gateAct("delete", "Delete", "high", "record_card", { approvers: { default: "asker", peopleOnly: true } }),
    gateAct("transfer", "Hand over ownership", "high", "record_card", {
      approvers: { default: "asker", peopleOnly: true },
    }),
    gateAct("enroll_node", "Admit a computer to the Space", "high", "record_card", {
      approvers: { default: "asker", peopleOnly: true },
    }),
    gateAct("connection_change", "Change a company-wide connection", "high", "table", {
      approvers: { default: "asker", peopleOnly: true },
    }),
    gateAct("push_protected", "Push to a protected branch", "high", "diff", {
      appliesTo: { actors: ["agent", "automation"], humanToo: true },
    }),
    gateAct("install", "Install from a link", "high", "table", { approvers: { default: "asker", peopleOnly: true } }),
    gateAct("secret_export", "Export secrets", "high", "table", {
      appliesTo: { actors: ["agent", "automation"], humanToo: true },
    }),
    gateAct("site_promote", "Promote a site to production", "high", "deploy", {
      appliesTo: { actors: ["agent", "automation"], humanToo: true },
    }),
    // Running code with a site's production keys (a deploy, a ship, a variable that puts a key in front of code, a preview served as production), asked by anything but a person. Not an outward act: a turn's grant for an outward act
    // (an email, a post) can never lift it. Signed: pending, lead.
    gateAct("deploy", "Run code with a site's production keys", "high", "deploy", {
      approvers: { default: "asker", peopleOnly: true },
    }),
    gateAct("signature_send", "Send a document for signature", "high", "file"),
    gateAct("spend_raise", "Raise a spend cap", "medium", "table"),
    gateAct("signin_change", "Change how people sign in to the Space", "high", "record_card", {
      approvers: { default: "asker", peopleOnly: true },
    }),
    // Letting someone in or widening what they reach, asked by an agent, an outside actor or an Automation step (invitations, join requests, members, groups, grants, roles). Not an outward act: a turn's "email Sarah"
    // never covers it. Signed: lead, 20 Nov 2026.
    gateAct("admit", "Let someone in or change who can reach what", "medium", "record_card", {
      approvers: { default: "asker", peopleOnly: true },
    }),
    // What changes who may do what, or how much (grants, roles, rules, budgets, Vault items, members, hooks, automation definitions, skills, connectors, an agent's instructions, sign-in): a person may do it; an agent, an outside actor or an Automation step stops for a person unless a standing rule covers it. Signed: lead, 18 Dec 2026.
    gateAct("authority", "Change who may do what or how much", "high", "record_card", {
      approvers: { default: "asker", peopleOnly: true },
    }),
    // Changing the rules of access itself (a role's permissions, an exception, a Space policy, an outside actor, an approved plan): stops for a person every time, in every mode. Signed: lead, 20 Nov 2026.
    gateAct("access", "Change the rules of access", "high", "record_card", {
      approvers: { default: "asker", peopleOnly: true },
    }),
    // A session's use of the person's own GitHub (a push to the default branch, a merge, a delete of it): only the person it acts for lifts it, once. No Space rule, Always allow, goal or turn can.
    gateAct("github_approval", "Let a session use my GitHub", "high", "table", {
      approvers: { default: "asker", peopleOnly: true },
    }),
    // Deleting an agent for good (F77): only a person presses it, and any other caller stops here. No Space rule, Always allow, goal or turn lifts it.
    gateAct("agent_erase", "Delete an agent for good", "high", "record_card", {
      approvers: { default: "asker", peopleOnly: true },
    }),
    // Ask mode in a chat: the agent stops before any step that changes something and the person it works for allows it, whatever the step is.
    gateAct("approve", "Allow this step", "medium", "doc_excerpt", {
      approvers: { default: "asker", peopleOnly: true },
    }),
  ],
  events: [
    ev("gate.requested", "A gated act stopped and became an Approve task with the exact preview", {
      p: {
        holdId,
        act: actKey,
        capName: t.str(),
        taskId: id.task,
        principal: principalRef,
        actingFor: t.opt(t.str()),
        runId: t.opt(id.run),
        expiresAt: t.ts(),
        askedBy: t.opt(principalRef),
      },
      subject: ["task", "/taskId"],
      vis: "participants",
      retention: "audit",
      label: "subject",
    }),
    ev("gate.approved", "A gated act was approved and released", {
      p: {
        holdId,
        act: actKey,
        taskId: id.task,
        by: t.str(),
        forPerson: t.opt(t.str()),
        askedBy: t.opt(principalRef),
        ...heldFrom,
      },
      subject: ["task", "/taskId"],
      vis: "participants",
      retention: "audit",
      label: "subject",
    }),
    ev("gate.revised", "A held message was edited before it was sent: the approval is bound to the new words", {
      p: {
        holdId,
        act: actKey,
        taskId: id.task,
        by: t.str(),
        was: t.str({ maxLength: 20000 }),
        now: t.str({ maxLength: 20000 }),
      },
      subject: ["task", "/taskId"],
      vis: "participants",
      retention: "audit",
      label: "subject",
    }),
    ev("gate.set_aside", "The person set a held call's card aside; the call waits", {
      p: { holdId, taskId: id.task, capName: t.str(), agentId: t.opt(id.agent), actingFor: t.opt(t.str()) },
      subject: ["task", "/taskId"],
      vis: "participants",
      label: "subject",
    }),
    ev("gate.denied", "A gated act was sent back or dropped", {
      p: {
        holdId,
        act: actKey,
        taskId: id.task,
        by: t.str(),
        mode: t.enm("send_back", "drop"),
        note: t.opt(t.str()),
        askedBy: t.opt(principalRef),
        ...heldFrom,
      },
      subject: ["task", "/taskId"],
      vis: "participants",
      retention: "audit",
      label: "subject",
    }),
    ev("gate.expired", "A hold timed out: dropped or escalated to a delegate or role", {
      p: {
        holdId,
        act: actKey,
        taskId: id.task,
        outcome: t.enm("dropped", "escalated"),
        escalatedTo: t.opt(t.str()),
        askedBy: t.opt(principalRef),
      },
      subject: ["task", "/taskId"],
      vis: "participants",
      retention: "audit",
      label: "subject",
      trigger: { title: "A gated act expires", fields: ["/act"] },
    }),
    ev(
      "gate.approver_moved",
      "The person or role a held act waits on changed (the task was assigned, delegated or escalated): who moved it, from whom, to whom",
      {
        p: {
          holdId,
          act: actKey,
          taskId: id.task,
          from: t.opt(t.obj({ kind: t.str(), id: t.str() })),
          to: t.obj({ kind: t.str(), id: t.str() }),
          by: t.opt(t.str()),
          how: t.enm("assigned", "delegated", "escalated"),
        },
        subject: ["task", "/taskId"],
        vis: "participants",
        retention: "audit",
      },
    ),
    ev("gate.rule_changed", "A Gate rule changed (Space default, owner floor or per-agent override)", {
      p: { act: actKey, scope: t.enm("space", "floor", "agent"), agentId: t.opt(id.agent), by: t.str() },
      subject: ["entity", "/act"],
      retention: "audit",
    }),
  ],
  capabilities: [
    write(
      "gate.park",
      "Park a call that authorize held: render the exact preview, create the Approve task, park the call (called by invoke)",
      {
        in: {
          capName: t.str({ examples: ["mail.send"] }),
          capVersion: t.int({ minimum: 1 }),
          input: t.json(),
          payloadHash: t.str(),
          act: actKey,
          principal: principalRef,
          actingFor: t.opt(t.str()),
          decisionId: t.str(),
          runId: t.opt(id.run),
          threadId: t.opt(id.thread),
          step: t.opt(stepRef),
          closedWords: t.opt(t.bool()),
          // the facts from memory that brought that question: the card names them
          closedFacts: t.opt(t.arr(t.str())),
          // what started the call, when it was not a person's own press (a push): the rule is judged as for anything that is not a person
          origin: t.opt(t.str()),
          // Ask the person (docs/ask-the-person.md): an agent asked the person this runs as (principal); only that person approves it, and the card names the agent and what happens. `named`: the card says what this very call does, not what the action does in general.
          ask: t.opt(t.obj({ by: principalRef, what: t.str(), named: t.opt(t.bool()) })),
          // the page the call writes or opens up, and who sees it already: the question names them
          page: t.opt(t.obj({ name: t.opt(t.str()), seenBy: t.arr(t.obj({ kind: t.str(), id: t.str() })) })),
          // the file or folder the call opens to people who can not open it now, and who they are: the question names both
          opens: t.opt(t.obj({ name: t.str(), seenBy: t.arr(t.obj({ kind: t.str(), id: t.str() })) })),
          // held again although it carried a yes: what the person read has changed since (a mail that waited its time)
          changed: t.opt(t.bool()),
          // one matter, one agent: another agent wrote to this person lately, and the card says so
          note: t.opt(t.str()),
          // the question after many deletes: a yes covers the rest of this person's job in this chat
          rest: t.opt(t.obj({ person: t.str(), threadId: id.thread })),
        },
        out: { holdId, taskId: id.task, runId: t.opt(id.run) },
        emits: ["gate.requested", "gate.revised"],
        idem: "key",
        audit: "always",
      },
    ),
    write(
      "gate.grants.set",
      "Replace what an automation may send without a hold, for its definition as saved now. A person pressing Save or Turn on writes rows for the outward steps it names; anyone else leaves the automation with none. carry moves the rows of fromHash to defHash and adds none",
      {
        in: {
          automationId: id.automation,
          defHash: t.str(),
          press: t.enm("save", "on", "carry"),
          fromHash: t.opt(t.str()),
          steps: t.arr(
            t.obj({ stepId: t.str(), act: actKey, targets: t.arr(t.str()), computed: t.bool(), changed: t.bool(), person: t.opt(t.bool()), unknown: t.opt(t.bool()) }),
          ),
        },
        out: { grants: t.arr(grantRow) },
        perm: null,
        level: "view",
        audit: "always",
        idem: "natural",
      },
    ),
    write(
      "gate.grants.take",
      "System: does a grant cover this call? Asked by the Gate hook at act time, it spends a single-use grant; only the server may call it",
      {
        gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
        in: {
          act: actKey,
          targets: t.arr(t.str()),
          step: t.opt(stepRef),
          // the step has a field Vyre does not know: only a person's own step (row target *) is covered
          unknown: t.opt(t.bool()),
          // only say whether the person ordered every one of these targets; nothing is spent (with turn)
          peek: t.opt(t.bool()),
          turn: t.opt(t.obj({ person: t.str(), threads: t.arr(id.thread, { minItems: 1 }) })),
          // judge as if no outside words had been read: whether the silent check (gate.check) takes the card's place
          unmarked: t.opt(t.bool()),
          never: t.opt(t.obj({ person: t.str(), threads: t.arr(id.thread, { minItems: 1 }) })),
          // a new address on a saved contact: granted while no outside words were read, else only when the person ordered it
          change: t.opt(t.obj({ person: t.str(), threads: t.arr(id.thread, { minItems: 1 }) })),
          always: t.opt(t.obj({ person: t.str(), agentId: t.str(), threads: t.arr(id.thread), cap: t.str(), scope: t.opt(t.str()), plain: t.opt(t.bool()), sender: t.opt(t.str()), from: t.opt(t.str()), opens: t.opt(t.arr(t.str())) })),
          // the rule already said run: granted unless one of these threads read outside words (the rule of two)
          outside: t.opt(t.obj({ threads: t.arr(id.thread, { minItems: 1 }) })),
          // one more delete in a job (threadId, its topmost chat), made in the chat `from`: granted until there are many
          bin: t.opt(t.obj({ person: t.str(), threadId: id.thread, from: id.thread, target: t.str() })),
        },
        out: { granted: t.bool(), spent: t.opt(t.arr(t.str())) },
        perm: null,
        level: "view",
        idem: "natural",
      },
    ),
    write(
      "gate.grants.goal",
      "System: what a goal may do without a hold. The owner's press on the goal names the acts (set); the goal's own chats are where they hold, and only while it runs (threads, empty to end them). Only the goals module calls it",
      {
        in: {
          goalId: id.goal,
          person: id.user,
          threads: t.arr(id.thread),
          until: t.ts(),
          set: t.opt(t.arr(t.obj({ act: actKey, target: t.str({ minLength: 1 }) }), { maxItems: 10 })),
        },
        out: { acts: t.int({ minimum: 0 }), rows: t.int({ minimum: 0 }) },
        gate: { act: "admit", when: "gate.goal_gives(input)" },
        perm: null,
        level: "view",
        audit: "always",
        idem: "natural",
      },
    ),
    write(
      "gate.grants.give_back",
      "System: hand back the turn grants a call spent when the call was refused before it went out; only the server may call it",
      {
        gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
        in: { ids: t.arr(t.str(), { minItems: 1 }) },
        out: { returned: t.int() },
        perm: null,
        level: "view",
        idem: "natural",
      },
    ),
    write(
      "gate.allow.set",
      "Always allow: a rule the Gate reads, for one agent, one chat, one project or everywhere, one act and one target. It holds until it is taken back, unless days are named. Local changes are a person's to allow; an outward act needs an admin; money is never allowed this way",
      {
        gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
        in: {
          act: actKey,
          target: t.str({ minLength: 1 }),
          agentId: t.opt(id.agent),
          threadId: t.opt(id.thread),
          projectId: t.opt(id.project),
          everywhere: t.opt(t.bool()),
          days: t.opt(t.int({ minimum: 1, maximum: 90 })),
          recipient: t.opt(t.bool()),
          keepAsking: t.opt(t.bool()),
          sender: t.opt(t.str({ description: "The mailbox or number a rule for one recipient holds for, as the offer names it" })),
        },
        out: { rule: t.opt(allowRow) },
        perm: null,
        level: "view",
        audit: "always",
        errors: ["validation.bad_input", "permission.role_lacks_permission"],
      },
    ),
    read(
      "gate.allow.list",
      "What may go without asking: your Always allow rules and the automations your press gave permission to",
      {
        in: {},
        out: { rules: t.arr(allowRow) },
        perm: null,
        level: "view",
      },
    ),
    read(
      "gate.allow.used",
      "What ran without asking under your Always allow rules, newest first; in one chat when it is named",
      {
        in: { threadId: t.opt(id.thread) },
        out: { used: t.arr(t.obj({ ruleId: t.str(), agentId: id.agent, threadId: t.opt(id.thread), act: actKey, cap: t.str(), target: t.opt(t.str()), usedAt: t.ts() })) },
        perm: null,
        level: "view",
      },
    ),
    read("gate.hold_time.list", "The actions you set your own hold time for, and when", {
      in: {},
      out: { times: t.arr(t.obj({ cap: t.str(), seconds: t.int({ minimum: 3 }), setAt: t.ts() })) },
      perm: null,
      level: "view",
    }),
    write("gate.hold_time.set", "Set how many seconds a person holds the card for one action: 3 or more, no longest; no seconds goes back to the default", {
      gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
      idem: "natural",
      in: { cap: t.str({ description: "The action, such as files.delete" }), seconds: t.opt(t.int()) },
      out: { ok: t.bool() },
      perm: null,
      level: "view",
      audit: "always",
      errors: ["validation.bad_input"],
      tool: "meta",
    }),
    write(
      "gate.allow.remove",
      "Take an Always allow rule or an automation's permission back. It stops at the next act",
      {
        gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
        in: { id: t.str() },
        out: { ok: t.bool() },
        perm: null,
        level: "view",
        audit: "always",
        errors: ["permission.not_found"],
      },
    ),
    write("gate.judge", "System: does a step plainly do what the person asked? A small model on their AI account answers, and the Gate hook asks it for a few steps only", {
      in: { threadId: id.thread, agentId: id.agent, capability: t.str(), step: t.str() },
      out: { allow: t.bool() },
      perm: null,
      level: "view",
      idem: "none",
    }),
    write("gate.check", "System: an agent read outside words and takes a serious step. A small model on their AI account looks whether a stranger's text could have talked it into it. Only the server may call it", {
      in: { threads: t.arr(id.thread, { minItems: 1 }), person: id.user, agentId: id.agent, capability: t.str(), step: t.str(), passes: t.bool(), clean: t.bool(), line: t.str(), general: t.opt(t.bool()), lock: t.opt(t.bool()) },
      out: { verdict: t.enm("go", "stop", "ask"), saidYes: t.opt(t.bool()) },
      perm: null,
      level: "view",
      idem: "none",
    }),
    write("gate.matter.take", "System: an agent takes a matter before its message leaves, so two agents do not answer one person about one thing. Only the server may call it", {
      in: {
        people: t.arr(t.arr(t.str(), { minItems: 1 }), { description: "Per recipient, every key it is known by" }),
        subjects: t.arr(t.str()),
        agentId: id.agent,
        threadId: t.opt(id.thread),
        sendAt: t.opt(t.ts()),
        person: t.opt(id.user),
        yes: t.opt(t.bool()),
        // only look: nothing is written
        peek: t.opt(t.bool()),
      },
      out: { result: t.enm("ok", "asks", "taken"), attempt: t.opt(t.str()), agentId: t.opt(id.agent), address: t.opt(t.str()) },
      perm: null,
      level: "view",
      idem: "none",
    }),
    write("gate.matter.settle", "System: how a send ended, for the matter it took. Only the server may call it", {
      in: { attempt: t.str(), outcome: t.enm("sent", "free", "waiting", "dropped"), taskId: t.opt(id.task) },
      out: { ok: t.bool() },
      perm: null,
      level: "view",
      idem: "natural",
    }),
    write("gate.matter.free", "Let any agent write to this address again. A person only", {
      in: { address: t.str({ minLength: 3 }) },
      out: { freed: t.int({ minimum: 0 }) },
      perm: null,
      level: "view",
      idem: "natural",
    }),
    write("gate.left.add", "System: record what an agent left undone in a chat on Never ask", {
      in: {
        what: leftWhat,
        person: t.opt(id.user),
        agentId: t.opt(id.agent),
        threads: t.arr(id.thread, { minItems: 1, description: "Its own chat first, then the ones above it" }),
        capName: t.opt(t.str()),
        act: t.opt(actKey),
        input: t.json(),
        messageId: t.opt(id.message),
      },
      out: { ok: t.bool() },
      perm: null,
      level: "view",
      idem: "none",
    }),
    write("gate.left.done", "System: a step that was left undone went through after all, so its line leaves the list. Only the server may call it", {
      in: { person: id.user, threads: t.arr(id.thread, { minItems: 1 }), capName: t.str(), input: t.json() },
      out: { ok: t.bool() },
      perm: null,
      level: "view",
      idem: "natural",
    }),
    read("gate.left.list", "What your agents left undone because nobody was asked: refused steps, and questions and commands kept for later", {
      in: { ...pageIn },
      out: {
        lines: t.arr(
          t.obj({
            id: t.id("lft"),
            agentId: id.agent,
            threadId: id.thread,
            what: leftWhat,
            words: t.opt(t.str()),
            why: t.opt(t.str()),
            messageId: t.opt(id.message),
            times: t.int({ minimum: 1 }),
            at: t.ts(),
            fromOutside: t.bool({ description: "Words from outside the Space had reached that chat" }),
          }),
        ),
        ...pageOut,
      },
      perm: null,
      level: "view",
    }),
    write("gate.left.clear", "Take lines off your own list of what agents left undone. Nothing is done or allowed by it", {
      in: { ids: t.arr(t.id("lft"), { minItems: 1, maxItems: 500 }) },
      out: { cleared: t.int({ minimum: 0 }) },
      perm: null,
      level: "view",
      idem: "natural",
    }),
    write(
      "gate.taint.mark",
      "System: outside words entered the turn in these threads, and the links a page gave are now known. Only the server may call it",
      {
        in: { threads: t.arr(id.thread, { minItems: 1 }), source: t.str(), links: t.opt(t.arr(t.str())) },
        out: { ok: t.bool() },
        perm: null,
        level: "view",
        idem: "natural",
      },
    ),
    read("gate.text.outside", "System: which of these things came from outside the Space. Only the server and its modules may ask", {
      in: {
        ids: t.arr(t.str()),
        toLeaveOut: t.opt(t.bool({ description: "Asked only to leave their words out of the answer, so the asking does not mark the chat" })),
      },
      out: { outside: t.arr(t.str()) },
      perm: null,
      level: "view",
    }),
    read(
      "gate.links.known",
      "System: did the person give this link, or did a page already read in this chat link to it",
      {
        in: { url: t.str(), threads: t.arr(id.thread, { minItems: 1 }) },
        out: { known: t.bool() },
        perm: null,
        level: "view",
      },
    ),
    write(
      "gate.grants.ask",
      "What a person asks for in their own message: one single-use grant per act and target, read from their words by the server before the turn starts",
      {
        gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
        in: {
          threadId: id.thread,
          messageId: id.message,
          asked: t.arr(t.obj({ act: actKey, target: t.str() })),
          links: t.opt(t.arr(t.str())),
          stopped: t.opt(t.arr(t.str())),
          named: t.opt(
            t.arr(t.str(), {
              description:
                "The addresses the message plainly orders something sent to: the only ones a Never ask agent may still write to after it read outside words",
            }),
          ),
          changes: t.opt(
            t.arr(t.str(), {
              description: "The new addresses the message plainly orders put on a contact: the only ones an agent may still save there by itself after it read outside words",
            }),
          ),
          // what the message ends of the orders before it in this chat (lib/named.ts); left out, it ends all of them
          ends: t.opt(t.enm("none", "sent", "all")),
          // the person edited this message: only take back what it asked for
          takeBack: t.opt(t.bool()),
          // the message says stop or do not (lib/asked.ts callsOff): what this person asked for in the jobs that left this chat, and has not gone out, asks again. "here" too: also what still waits in this chat
          callsOff: t.opt(t.enm("jobs", "here")),
          // messages here whose job waits for a thread of its own: this message is no answer to them, so what they asked for stands
          waiting: t.opt(t.arr(id.message)),
          // a job typed on Home moved to its own thread (threadId): what its message, messageId in this chat, asked for goes along, and nothing new is asked
          movedFrom: t.opt(id.thread),
          // the message is an option an agent offered, pressed: it only ends earlier orders
          pressed: t.opt(t.bool()),
          // the message is only an answer on a question or plan card: theirs, but not typed words, so it does not end the asking a reviewer redo started
          card: t.opt(t.bool()),
          since: t.opt(
            t.ts({
              description:
                "When the agent last replied in the thread: what was asked since then still counts, so a second message with no extra words does not take back the first",
            }),
          ),
        },
        out: { ok: t.bool() },
        perm: null,
        level: "view",
        idem: "natural",
      },
    ),
    write(
      "gate.release",
      "Re-invoke the parked capability with an approval token bound to the payload hash, then resume the turn or step",
      {
        gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
        in: {
          holdId,
          taskId: id.task,
          approvalToken: t.str({ description: "Approval token, valid 10 minutes, bound to the payload hash" }),
        },
        out: { result: t.json() },
        on: ["task", "/taskId"],
        level: "use",
        emits: ["gate.approved", "gate.approver_moved"],
        audit: "always",
        idem: "natural",
        errors: ["permission.expired", "validation.precondition_failed"],
      },
    ),
    // The edit of a held message: the stored call is rewritten (its words only), the hash the approval is bound to is made again, and the task's card shows it was edited by the person. The person who may approve it
    // may revise it; the agent cannot, and a held act that is not a message cannot be edited. Approving after the edit sends the edited words.
    write(
      "gate.holds.revise",
      "Change what a held message says before it is sent. The approval is bound to the new words and the card says it was edited",
      {
        gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
        in: {
          holdId,
          taskId: id.task,
          body: t.str({ maxLength: 20000 }),
          title: t.opt(t.str({ maxLength: 300 })),
          // an email only: who it goes to, its subject, and its words with bold, italic, lists and links (then `body` is not used)
          to: t.opt(t.arr(t.str({ maxLength: 320 }), { maxItems: 100 })),
          cc: t.opt(t.arr(t.str({ maxLength: 320 }), { maxItems: 100 })),
          subject: t.opt(t.str({ maxLength: 1000 })),
          html: t.opt(t.str({ maxLength: 60000 })),
        },
        out: { ok: t.bool(), edited: t.int() },
        on: ["task", "/taskId"],
        level: "use",
        emits: ["gate.revised"],
        audit: "always",
        errors: ["validation.precondition_failed", "permission.no_grant"],
      },
    ),
    write("gate.deny", "Deny a hold: send back with a note for the asker thread, or drop the call", {
      in: { holdId, taskId: id.task, mode: t.enm("send_back", "drop"), note: t.opt(t.str()) },
      out: { ok: t.bool() },
      on: ["task", "/taskId"],
      level: "use",
      emits: ["gate.denied"],
      audit: "always",
    }),
    write(
      "gate.expire",
      "Apply the timeout of a hold: drop it or escalate to the delegate or role (called by the scheduler)",
      {
        in: { holdId },
        out: { outcome: t.enm("dropped", "escalated", "away"), escalatedTo: t.opt(t.str()) },
        emits: ["gate.expired"],
        audit: "always",
      },
    ),
    read(
      "gate.effective_rule",
      "The effective rule for a principal and act: the strictest of Space policy, owner floor and agent.toml",
      {
        in: { principal: principalRef, act: actKey, adminOnly: t.opt(t.bool()) },
        out: {
          hold: t.bool(),
          adminRule: t.bool(),
          reason: t.str(),
          approvers: approverRule,
          peopleOnly: t.bool(),
          afterHours: t.int(),
          onTimeout: t.enm("drop", "escalate"),
          sources: t.obj({
            space: t.enm("hold", "allow"),
            floor: t.opt(t.enm("hold", "allow")),
            agent: t.opt(t.enm("hold", "allow")),
          }),
        },
        tool: "meta",
        agent: true,
      },
    ),
    read("gate.agent_lines.get", "An agent's two lists for the person looking: what it does by itself and what it asks first, one line each", {
      in: { agentId: id.agent },
      out: { lines: t.arr(agentLine) },
      tool: "engineer",
    }),
    write("gate.agent_lines.set", "Set one line to ask first or do by itself (Always allow until taken back, or the agent's rule). Money still asks, sending needs an admin", {
      idem: "natural",
      gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
      in: { agentId: id.agent, act: actKey, asks: t.bool() },
      out: { line: agentLine },
      perm: null,
      level: "view",
      emits: ["gate.rule_changed"],
      audit: "always",
      errors: ["validation.precondition_failed", "permission.role_lacks_permission"],
    }),
    read("gate.acts.list", "The ten Gate act kinds with risk, preview and who they apply to", {
      in: {},
      out: { acts: t.arr(t.obj({ key: actKey, title: t.str(), risk, humanToo: t.bool(), peopleOnly: t.bool() })) },
      tool: "meta",
    }),
    read("gate.rules.list", "List Gate rules: Space defaults, the owner floor and per-agent overrides", {
      in: { scope: t.opt(t.enm("space", "floor", "agent")), agentId: t.opt(id.agent) },
      out: { rules: t.arr(ruleRow) },
      tool: "engineer",
    }),
    write(
      "gate.rules.set",
      "Set a Gate rule for an act at the Space, owner floor or agent level; a rule can never loosen the strictest level",
      {
        gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
        in: {
          act: actKey,
          scope: t.enm("space", "floor", "agent"),
          agentId: t.opt(id.agent),
          mode: t.enm("hold", "allow"),
          approvers: t.opt(approverRule),
          agentOkFor: t.opt(risk),
          afterHours: t.opt(t.int({ minimum: 1 })),
          onTimeout: t.opt(t.enm("drop", "escalate")),
          escalateTo: t.opt(t.enm("delegate", "role")),
        },
        out: { rule: ruleRow },
        perm: "policy.manage",
        level: "manage",
        risk: "high",
        emits: ["gate.rule_changed"],
        audit: "always",
        tool: "engineer",
        errors: ["validation.precondition_failed"],
      },
    ),
    read("gate.holds.list", "List holds with their state, act and task", {
      in: { states: t.opt(t.arr(holdState)), act: t.opt(actKey), runId: t.opt(id.run), ...pageIn },
      out: { holds: t.arr(holdRow), ...pageOut },
      tool: "meta",
      label: "filter",
    }),
    write(
      "gate.result.take",
      "System: hand the engine the answer of an approved call for a chat turn parked on it, once, and clear it. Only the server may call it; a requester or approver never reads the answer here.",
      {
        in: { holdId },
        out: { found: t.bool(), result: t.opt(t.json()) },
        perm: null,
        level: "view",
        idem: "natural",
      },
    ),
    read("gate.keys.list", "List the calls that began and never said how they ended, so a person can check the other side", {
      in: {},
      out: {
        keys: t.arr(
          t.obj({ keyId: t.str(), capability: t.str(), askedBy: t.str(), startedAt: t.int() }),
        ),
      },
      perm: "policy.manage",
      level: "manage",
      errors: ["permission.role_lacks_permission"],
    }),
    write(
      "gate.keys.release",
      "Free a call that began and never said how it ended, after looking on the other side: the same call may then be made again",
      {
        in: { keyId: t.str({ minLength: 1 }), startedAt: t.int() },
        out: { released: t.bool(), capability: t.str(), askedBy: t.str(), startedAt: t.int() },
        idem: "natural",
        gate: { act: "authority", scope: "keys", when: "gate.by_actor(input)" },
        perm: "policy.manage",
        level: "manage",
        risk: "high",
        audit: "always",
        errors: ["validation.bad_input", "validation.not_found", "permission.role_lacks_permission"],
      },
    ),
    read("gate.holds.chat", "System: the chat a held call came from, to wake the agent there. Only the server may ask", {
      in: { holdId },
      out: { threadId: t.opt(id.thread) },
      perm: null,
      level: "view",
    }),
    read("gate.holds.get", "Read one hold", { in: { holdId }, out: { hold: holdRow, offer: t.opt(t.obj({ agentId: id.agent, threadId: id.thread, act: actKey, target: t.str(), sender: t.opt(t.str()) })) }, tool: "meta", label: "check" }),
  ],
  settings: [
    setting(
      "gate.drafted_by_label",
      "space",
      "Policies",
      "Label outward messages as drafted by an agent",
      t.bool(),
      true,
    ),
    setting(
      "gate.email_backstop_hours",
      "space",
      "Policies",
      "Hours before one email reminds the approver",
      t.int({ minimum: 1, maximum: 72 }),
      4,
      { floorable: true },
    ),
    setting(
      "gate.timeout_hours",
      "space",
      "Policies",
      "Default hours before a hold times out",
      t.int({ minimum: 1, maximum: 720 }),
      24,
    ),
    setting(
      "gate.work_without_asking",
      "space",
      "Policies",
      "Agents may work without asking",
      t.bool(),
      true,
    ),
  ],
  screens: [
    screen("gate.rules", "console", "ui:GateRules", {
      q: {
        rules: ["gate.rules.list", { scope: "/state/scope", agentId: "/state/agentId" }, true],
        acts: ["gate.acts.list", {}, false],
        holds: ["gate.holds.list", { states: "/state/states" }, true],
      },
      a: {
        set: [
          "gate.rules.set",
          {
            act: "/draft/act",
            scope: "/draft/scope",
            agentId: "/draft/agentId",
            mode: "/draft/mode",
            approvers: "/draft/approvers",
            afterHours: "/draft/afterHours",
            onTimeout: "/draft/onTimeout",
          },
        ],
      },
      needs: ["policy.manage"],
      empty: "No rules set; the Space defaults apply",
    }),
  ],
});
