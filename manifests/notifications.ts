// notifications (lane L6): three levels, nothing to set up (spec 2.24, 4.10). Owns every NotificationKindDef, the notification entity,
// away and delegate, mute, push registration and the digest collector. The async consumer `notifications.fanout` turns events into rows.
// DECISION: kind level and place follow spec 2.24. Needs you lives in Chats, so approvals and agent blocks target place 'chats'.
// DECISION: the agent interrupt cap (3 per person per hour, the rest go to the digest and the agent is told) is enforced in notifications.send
// through agentRateKey; the capability rate limit below only guards against floods.
// DECISION: notifications.send is declared outward with an explicit no-act gate: a push carries no content and is not an act of speech.
import {
  defineManifest,
  entity,
  ev,
  notif,
  outward,
  read,
  screen,
  setting,
  t,
  write,
} from "../packages/contracts/src/index.ts";
import { id, pageIn, pageOut, RESOURCE_TYPES, resourceRef } from "./_common.ts";
import { TERMS } from "../lib/words/terms.ts";

/** What a notice is about: a thing with its own access, or a Forum post, which has its project's. */
const about = t.obj({ type: t.enm(...RESOURCE_TYPES, "post"), id: t.str({ examples: ["rec_a1b2c3"] }) });

const level = t.enm("interrupt", "badge", "digest");
const place = t.enm(
  "home",
  "chats",
  "inbox",
  "records",
  "files",
  "apps",
  "automations",
  "vault",
  "settings",
  "console",
);
const kindKey = t.enm(
  "approval.requested",
  "answer.requested",
  "unblock.requested",
  "approval.backstop",
  "dm",
  "mention",
  "call.incoming",
  "agent.blocked",
  "incident.owned",
  "task.assigned",
  "reply.followed",
  "agent.task_finished",
  "digest.away",
  "mention.thread",
  "run.failed",
  "conflict.needs_you",
  "access.requested",
  "access.decided",
  "sync.attention",
  "health.degraded",
  "problem.report",
  "member.joined",
  "setup.used",
  "member.join_requested",
  "limit.hit",
  "vault.rotation_due",
  "vault.key_expiring",
  "rule.broken",
  "reply.thread",
  "task.turn",
  "task.returned",
  "task.finished",
  "task.unseen",
  "task.waiting",
  "task.due",
  "task.reminder",
  "machine.alert",
  "license.reminder",
  "numbers.review",
  "item.shared",
  "space.deletion_scheduled",
  "space.deletion_cancelled",
  "ci.paused",
  "hook.asked",
);
const notificationRow = t.obj({
  id: id.notification,
  kind: kindKey,
  level,
  place,
  title: t.str(),
  body: t.opt(t.str()),
  subject: t.opt(about),
  count: t.int({ minimum: 1 }),
  at: t.ts(),
  seenAt: t.opt(t.ts()),
  urgent: t.opt(t.bool()),
  holdKind: t.opt(t.enm("send", "money", "keys", "code", "delete", "other")),
  actions: t.arr(t.obj({ label: t.str(), cap: t.str() })),
  spaceId: id.space,
});
const hours = t.obj({
  days: t.arr(t.int({ minimum: 0, maximum: 6 }), { description: "0 is Sunday" }),
  from: t.str({ pattern: "^[0-2][0-9]:[0-5][0-9]$", examples: ["09:00"] }),
  to: t.str({ pattern: "^[0-2][0-9]:[0-5][0-9]$", examples: ["18:00"] }),
  tz: t.str({ examples: ["Asia/Karachi"] }),
});
const rules = t.obj({
  workingHours: t.opt(hours),
  emailBackstop: t.bool(),
  mutedAgents: t.arr(id.agent),
  mutedChannels: t.arr(id.channel),
  mutedRecords: t.arr(id.record),
});
const channel = t.enm("desktop", "phone", "email");
const delegateTo = t.obj({ kind: t.enm("person", "role", "none"), id: t.opt(t.str({ examples: ["usr_a1b2c3"] })) });
const mutable = t.obj({
  kind: t.enm("person", "agent", "channel", "record", "thread"),
  id: t.str({ examples: ["agt_a1b2c3"] }),
});

export default defineManifest({
  id: "notifications",
  title: "Notifications",
  owner: "L6",
  entities: [
    entity(
      "notification",
      "notifications_items",
      "ntf_",
      {
        person: "person",
        kind: "choice",
        level: "choice",
        place: "choice",
        title: "text",
        body: "text",
        subject_type: "text",
        subject_id: "text",
        collapse_key: "text",
        count: "number",
        at: "datetime",
        seen_at: "datetime",
        urgent: "checkbox",
        actions: "text",
        run_id: "text",
        trace_id: "text",
      },
      "space",
      {
        ownerField: "person",
        sync: { profile: { desktop: "all", phone: "window", web: "window" }, window: { days: 30, recentCount: 200 } },
      },
    ),
  ],
  notificationKinds: [
    notif("approval.requested", "interrupt", "chats", "Approval needed: {{title}}", {
      pushTitle: "{{space}} needs you",
      actions: [
        { label: TERMS.allow.screen, cap: "tasks.act" },
        { label: TERMS.deny.screen, cap: "tasks.act" },
      ],
      agentRateKey: "agent_interrupt",
      backstopEmailAfterHours: 4,
    }),
    notif("answer.requested", "interrupt", "chats", "Needs your answer: {{title}}", {
      pushTitle: "{{space}} needs you",
      agentRateKey: "agent_interrupt",
      actions: [{ label: "Answer", cap: "tasks.act" }],
      backstopEmailAfterHours: 4,
    }),
    notif("unblock.requested", "interrupt", "chats", "Needs you: {{title}}", {
      pushTitle: "{{space}} needs you",
      agentRateKey: "agent_interrupt",
      actions: [{ label: "Open", cap: "tasks.act" }],
      backstopEmailAfterHours: 4,
    }),
    notif("approval.backstop", "interrupt", "chats", "Still waiting on you: {{title}}", {
      pushTitle: "{{space}} needs you",
      actions: [{ label: "Open", cap: "tasks.act" }],
      respectHours: false,
    }),
    notif("dm", "interrupt", "chats", "Message from {{from}}", {
      pushTitle: "{{space}} needs you",
      agentRateKey: "agent_interrupt",
      actions: [{ label: "Reply", cap: "chat.post" }],
    }),
    notif("mention", "interrupt", "chats", "{{from}} mentioned you in {{where}}", {
      pushTitle: "{{space}} needs you",
      agentRateKey: "agent_interrupt",
      actions: [{ label: "Reply", cap: "chat.post" }],
    }),
    notif("call.incoming", "interrupt", "inbox", "Incoming call from {{from}}", {
      pushTitle: "{{space}} is calling",
      respectHours: false,
    }),
    notif("agent.blocked", "interrupt", "chats", "{{agent}} is blocked: {{reason}}", {
      pushTitle: "{{space}} needs you",
      agentRateKey: "agent_interrupt",
      actions: [{ label: "Unblock", cap: "tasks.act" }],
    }),
    notif("incident.owned", "interrupt", "console", "Incident you own: {{title}}", {
      pushTitle: "{{space}} needs you",
      respectHours: false,
    }),
    notif("task.assigned", "badge", "chats", "{{from}} {{what}}: {{title}}", {
      actions: [{ label: "Start", cap: "tasks.transition" }],
    }),
    // the baton reached a person: their review, their approval, or work sent back to them (l-tasks)
    notif("task.turn", "interrupt", "chats", '{{from}} handed in "{{title}}" for your {{step}}', {
      pushTitle: "{{space}} needs you",
      agentRateKey: "agent_interrupt",
      actions: [{ label: "Open", cap: "tasks.act" }],
      backstopEmailAfterHours: 4,
    }),
    notif("task.returned", "interrupt", "chats", '{{from}} sent "{{title}}" back: {{note}}', {
      pushTitle: "{{space}} needs you",
      agentRateKey: "agent_interrupt",
      actions: [{ label: "Open", cap: "tasks.act" }],
    }),
    notif("task.finished", "badge", "chats", '{{from}} finished "{{title}}"', { agentRateKey: "agent_interrupt" }),
    notif("task.unseen", "interrupt", "chats", '{{from}} has not seen: {{title}}', { agentRateKey: "agent_interrupt", pushTitle: "{{space}} needs you", actions: [{ label: "Open", cap: "tasks.act" }] }),
    notif("task.waiting", "interrupt", "chats", "Still waiting on you: {{title}}", { pushTitle: "{{space}} needs you", actions: [{ label: "Open", cap: "tasks.act" }] }),
    notif("task.due", "badge", "chats", "{{when}}: {{title}}", { actions: [{ label: "Open", cap: "tasks.act" }] }),
    notif("task.reminder", "interrupt", "chats", "Reminder: {{title}}", { pushTitle: "{{space}} reminder", respectHours: false, actions: [{ label: "Open", cap: "tasks.act" }] }),
    notif("reply.followed", "badge", "inbox", "New reply on {{where}}"),
    notif("agent.task_finished", "badge", "chats", "{{agent}} finished: {{title}}", {
      agentRateKey: "agent_interrupt",
    }),
    notif("digest.away", "digest", "home", "While you were away"),
    notif("mention.thread", "badge", "chats", "Mentioned in a thread: {{where}}", {
      actions: [{ label: "Reply", cap: "chat.post" }],
    }),
    notif("run.failed", "badge", "automations", "{{name}} failed: {{message}}", {
      actions: [{ label: TERMS.retry.screen, cap: "runs.retry" }],
    }),
    notif("conflict.needs_you", "badge", "records", "Two edits conflict on {{title}}", {
      actions: [{ label: "Resolve", cap: "tasks.act" }],
    }),
    notif("access.requested", "badge", "console", "{{from}} asks for {{level}} access to {{title}}", {
      actions: [{ label: "Review", cap: "tasks.act" }],
    }),
    notif("access.decided", "badge", "home", "Your access request for {{title}} was {{decision}}"),
    notif("item.shared", "badge", "inbox", "{{from}} shared {{title}} with you"),
    notif("sync.attention", "badge", "settings", "Sync needs attention on {{device}}"),
    notif("health.degraded", "badge", "console", "{{service}} is {{state}}"),
    // a machine needs a look (disk nearly full, memory pressure, offline with pinned work, a failed backup): one Inbox line for each admin, and the Console's dot on Machines
    notif("machine.alert", "badge", "inbox", "{{title}}", { actions: [{ label: "Open", cap: "machines.list" }] }),
    // the 30 days after an upgrade are running out: the body says where the code goes, so there is no button
    notif("license.reminder", "badge", "inbox", "{{title}}"),
    // the Space was scheduled for deletion, or the deletion was cancelled: one Inbox line for each admin, and an email to each (the date and the way to cancel)
    notif("space.deletion_scheduled", "badge", "inbox", "{{title}}", {
      actions: [{ label: "Cancel deletion", cap: "spaces.delete_cancel" }],
    }),
    notif("space.deletion_cancelled", "badge", "inbox", "{{title}}"),
    // suggested meanings that wait for a yes, once a week: one Inbox line for each admin
    notif("numbers.review", "badge", "inbox", "{{title}}"),
    // CI paused for the month: the cap is reached; one Inbox line for each admin
    notif("ci.paused", "badge", "console", "{{title}}", { actions: [{ label: "Open", cap: "ci.cost.month" }] }),
    // someone asked the admins about a hook that stopped something: one Inbox line for each admin, opening the Hooks list
    notif("hook.asked", "badge", "inbox", "{{title}}", { actions: [{ label: "Open", cap: "hooks.list" }] }),
    notif("problem.report", "badge", "console", "Problem report from {{from}}", {
      actions: [{ label: "Review", cap: "tasks.act" }],
    }),
    notif("member.joined", "digest", "home", "{{name}} joined {{space}}"),
    notif("setup.used", "digest", "home", "{{title}}"),
    // someone asked to join through the Request to join link: one line for each admin, opening Console > People > Requests
    notif("member.join_requested", "badge", "console", "{{name}} asked to join {{space}}", {
      actions: [{ label: "Review", cap: "members.join_requests.list" }],
    }),
    notif("limit.hit", "badge", "chats", "{{title}} hit its limit", {
      actions: [
        { label: "Raise once", cap: "tasks.act" },
        { label: "Stop", cap: "tasks.act" },
      ],
    }),
    notif("vault.rotation_due", "badge", "vault", "Time to rotate {{title}}", {
      actions: [{ label: "Mark rotated", cap: "vault.item.mark_rotated" }],
    }),
    notif("rule.broken", "interrupt", "chats", "Watchdog: {{title}}", { pushTitle: "{{space}} needs you" }),
    notif("vault.key_expiring", "badge", "vault", "{{title}} expires {{when}}", {
      actions: [{ label: "Mark rotated", cap: "vault.item.mark_rotated" }],
    }),
    // a reply in a chat thread you follow (you wrote the message it hangs off, replied in it, were mentioned in it or followed it). A burst collapses into one row per thread: "3 new replies in #intake"
    notif("reply.thread", "interrupt", "chats", "{{from}} replied in {{where}}", {
      pushTitle: "{{space}} needs you",
      agentRateKey: "agent_interrupt",
      actions: [{ label: "Reply", cap: "chat.post" }],
    }),
  ],
  events: [
    ev("notification.delivered", "A notification was delivered to a person at its level", {
      p: {
        notificationId: id.notification,
        person: t.str(),
        kind: kindKey,
        level,
        place,
        subject: t.opt(about),
        collapsed: t.bool(),
        pushed: t.bool(),
        device: t.opt(id.device),
      },
      subject: ["entity", "/notificationId"],
      vis: "owner",
      replay: "stub",
    }),
    ev("notification.seen", "Notifications were marked seen", {
      p: { person: t.str(), notificationIds: t.arr(id.notification), place: t.opt(place) },
      subject: ["entity", "/person"],
      vis: "owner",
    }),
    ev(
      "notification.capped",
      "An agent hit the interrupt cap; the notification went to the digest and the agent was told",
      {
        p: { person: t.str(), agentId: id.agent, kind: kindKey, perHour: t.int() },
        subject: ["entity", "/person"],
        vis: "owner",
      },
    ),
    ev("notification.muted", "A sender, channel or record was muted for a time", {
      p: { person: t.str(), target: mutable, until: t.ts() },
      subject: ["entity", "/person"],
      vis: "owner",
    }),
    ev("notification.unmuted", "A mute ended or was cleared", {
      p: { person: t.str(), target: mutable },
      subject: ["entity", "/person"],
      vis: "owner",
    }),
    ev("notification.rules_changed", "Notification settings changed (hours, backstop, mutes)", {
      p: { person: t.str(), fields: t.arr(t.str()) },
      subject: ["entity", "/person"],
      vis: "owner",
    }),
    ev("away.set", "A person set themselves away, until a time or with no end, with an approvals delegate or none", {
      p: { person: t.str(), until: t.opt(t.ts()), delegate: delegateTo },
      subject: ["entity", "/person"],
    }),
    ev("away.cleared", "A person is back; what waited is summarised", {
      p: { person: t.str(), waitedApprovals: t.int(), waitedDigest: t.int(), by: t.opt(t.enm("person", "activity")) },
      subject: ["entity", "/person"],
    }),
    ev("notification.push_registered", "A device registered a push token (token value not in the event)", {
      p: { person: t.str(), device: id.device, platform: t.enm("ios", "android", "mac", "windows", "web") },
      subject: ["entity", "/device"],
      vis: "owner",
    }),
    ev("notification.delegate_changed", "A standing approvals delegate chain changed", {
      p: { person: t.str(), chain: t.arr(delegateTo) },
      subject: ["entity", "/person"],
      vis: "owner",
    }),
  ],
  capabilities: [
    outward(
      "notifications.send",
      "Notify a person of a kind; collapses repeats, respects hours, mutes and away, caps agent interrupts, one device at a time",
      {
        in: {
          to: t.str({ examples: ["usr_a1b2c3"] }),
          kind: kindKey,
          subject: t.opt(about),
          data: t.opt(t.rec()),
          title: t.opt(t.str()),
          body: t.opt(t.str()),
          collapseKey: t.opt(t.str()),
          runId: t.opt(id.run),
        },
        out: {
          outcome: t.enm("interrupt", "badge", "digest", "dropped_muted", "capped"),
          notificationId: t.opt(id.notification),
        },
        gate: {
          act: "none",
          reason: "A push carries no content, only the Space name, and is rate limited; it is not an act of speech",
        },
        emits: ["notification.delivered", "notification.capped"],
        rate: { n: 120, perSeconds: 60, scope: "principal" },
        idem: "natural",
        audit: "none",
        level: "use",
        tool: "meta",
        // an agent may send only the kinds about it talking to someone (handlers/rules.ts SENDABLE_KINDS); the rest come from Vyre and module code, so its tool does not offer them
        agent: { planMode: "blocked", only: { kind: ["dm", "mention", "item.shared", "agent.task_finished"] } },
        errors: ["rate_limit.exceeded"],
      },
    ),
    read("notifications.list", "My notifications", {
      in: { place: t.opt(place), level: t.opt(level), urgent: t.opt(t.bool()), unseenOnly: t.opt(t.bool()), ...pageIn },
      out: { notifications: t.arr(notificationRow), ...pageOut },
      tool: "meta",
      label: "filter",
    }),
    read(
      "notifications.counts",
      "Counts for the rail (Needs you and direct conversations only) and a quiet dot per other place",
      {
        in: {},
        out: {
          rail: t.obj({ needsYou: t.int(), directConversations: t.int() }),
          dots: t.rec(t.int()),
          otherSpaces: t.arr(t.obj({ spaceId: id.space, needsYou: t.int() })),
        },
        tool: "meta",
      },
    ),
    // unseen_by_thread: always MY OWN unseen mentions, never another person's. With no threadIds: every thread I have one in, newest first, at most 500 (`capped` says there were more; the oldest are left out).
    // With threadIds: those only (at most 200; a thread with none is left out). It names only threads a notification was filed for me about, and the sidebar joins it onto the chats it already lists,
    // so a thread the asker cannot open is never shown.
    read(
      "notifications.unseen_by_thread",
      "My unseen mentions per chat or channel, for the sidebar's mention badge; only my own, newest first, at most 500 threads",
      {
        in: { threadIds: t.opt(t.arr(id.thread, { maxItems: 200 })) },
        out: {
          counts: t.arr(t.obj({ threadId: id.thread, mentions: t.int({ minimum: 1 }) })),
          capped: t.bool({ description: "More than 500 threads had an unseen mention; the oldest are left out" }),
        },
        level: "member",
        tool: "meta",
      },
    ),
    write("notifications.mark_seen", "Mark notifications seen by ids or for a whole place", {
      in: { notificationIds: t.opt(t.arr(id.notification)), place: t.opt(place) },
      out: { marked: t.int() },
      emits: ["notification.seen"],
      tool: "meta",
      offline: "queue",
    }),
    read("notifications.kinds.list", "Notification kinds with level and place", {
      in: {},
      out: {
        kinds: t.arr(
          t.obj({
            key: kindKey,
            level,
            place,
            title: t.str(),
            respectHours: t.bool(),
            mine: t.opt(t.obj({ level, channels: t.arr(channel) })),
          }),
        ),
      },
      tool: "meta",
    }),
    write(
      "notifications.kind.set_level",
      "Set how one notification kind reaches me: level, and desktop, phone or email. Give a level, channels or both; channels alone set the level (desktop or phone: interrupt, else badge). Approval reminders and owned incidents always Interrupt",
      {
        in: { kind: kindKey, level: t.opt(level), channels: t.opt(t.arr(channel, { maxItems: 3 })) },
        out: { kind: kindKey, level, channels: t.arr(channel) },
        level: "use",
        emits: ["notification.rules_changed"],
        tool: "meta",
        offline: "queue",
        errors: ["validation.bad_input", "validation.precondition_failed"],
      },
    ),
    read(
      "notifications.rules.get",
      "My notification settings: working hours, email backstop, muted agents, channels and records",
      { in: {}, out: { rules }, tool: "meta" },
    ),
    write("notifications.rules.set", "Change my notification settings", {
      gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
      in: {
        workingHours: t.opt(t.nullable(hours)),
        emailBackstop: t.opt(t.bool()),
        mutedAgents: t.opt(t.arr(id.agent)),
        mutedChannels: t.opt(t.arr(id.channel)),
        mutedRecords: t.opt(t.arr(id.record)),
      },
      out: { rules },
      level: "use",
      idem: "natural",
      emits: ["notification.rules_changed"],
      tool: "meta",
    }),
    read(
      "notifications.urgent_words.get",
      "The words I said are urgent: a notification from someone or something named by one reaches my phone while I am away",
      { in: {}, out: { words: t.arr(t.str()) }, agent: false },
    ),
    write(
      "notifications.urgent_words.set",
      "Set the words I say are urgent (\"Tidewater\"), at most 20; urgent is otherwise decided by code (L58), never by a model or a sender",
      {
        in: { words: t.arr(t.str({ maxLength: 60 }), { maxItems: 20 }) },
        out: { words: t.arr(t.str()) },
        level: "use",
        idem: "natural",
        emits: ["notification.rules_changed"],
        agent: false,
        errors: ["validation.bad_input"],
      },
    ),
    write("notifications.mute.set", "Mute a sender, channel, record or thread (default one hour)", {
      in: { target: mutable, minutes: t.opt(t.int({ minimum: 1, maximum: 525600 })) },
      out: { until: t.ts() },
      level: "use",
      emits: ["notification.muted"],
      tool: "meta",
      offline: "queue",
    }),
    write("notifications.mute.clear", "End a mute", {
      in: { target: mutable },
      out: { cleared: t.bool() },
      level: "use",
      emits: ["notification.unmuted"],
      tool: "meta",
    }),
    read("notifications.mute.list", "My active mutes", {
      in: {},
      out: { mutes: t.arr(t.obj({ target: mutable, until: t.ts() })) },
      tool: "meta",
    }),
    write(
      "notifications.away.set",
      "Set myself away, to a time or open ended; approvals go to a person, role or no one; calls only interrupt",
      {
        gate: { act: "authority", scope: "rules", when: "gate.by_actor(input)" },
        in: { until: t.opt(t.ts()), delegate: t.opt(delegateTo) },
        out: { until: t.opt(t.ts()) },
        level: "use",
        // held for any caller that is not a person, whatever the input (authority, scope rules; the gate above): naming who holds my approvals hands my authority over, and an away with no delegate and no end
        // stops interruptions, so a send act for the delegate case alone would hold less
        emits: ["away.set"],
        tool: "meta",
        offline: "queue",
        cli: "vyre away set",
      },
    ),
    write(
      "notifications.act",
      "Press a notification button without opening it: Allow approves and Don't allow rejects its request, as me. A button that needs words or a screen is refused",
      {
        in: { id: id.notification, action: t.str({ examples: ["Allow"] }) },
        out: { done: t.bool(), action: t.str() },
        level: "use",
        idem: "key",
        audit: "always",
        risk: "medium",
        gate: { act: "none", reason: "the person presses their own notification and the request is decided through tasks.act, which holds what needs holding" },
        errors: ["validation.not_found", "validation.bad_input", "validation.precondition_failed"],
        agent: false,
      },
    ),
    write("notifications.away.clear", "I'm Back: end away and return what waited", {
      in: {},
      out: { waitedApprovals: t.int(), waitedDigest: t.int(), digestId: t.opt(t.id("dgs")) },
      level: "use",
      emits: ["away.cleared"],
      tool: "meta",
      cli: "vyre away clear",
    }),
    read("notifications.away.get", "Am I away, until when, and who holds my approvals", {
      in: {},
      out: {
        away: t.bool(),
        until: t.opt(t.ts()),
        since: t.opt(t.ts()),
        delegate: t.opt(delegateTo),
        catchUp: t.opt(t.bool({ description: "Away ended because I did something, and my catch-up is waiting for I'm Back" })),
      },
      tool: "meta",
    }),
    read(
      "notifications.away.who",
      "Who in the Space is away right now and until when (what a teammate sees as a steady away dot); never the delegate",
      {
        in: {},
        out: { people: t.arr(t.obj({ person: t.str({ examples: ["usr_a1b2c3"] }), until: t.opt(t.ts()) })) },
        perm: null,
        tool: "meta",
      },
    ),
    read("notifications.delegate.get", "Who approves when I cannot, and next after them", {
      in: {},
      out: { chain: t.arr(delegateTo) },
      tool: "meta",
    }),
    write("notifications.delegate.set", "Set who approves when I cannot; a delegate never gains access", {
      in: { chain: t.arr(delegateTo, { maxItems: 5 }) },
      out: { chain: t.arr(delegateTo) },
      gate: { act: "send", when: "actor.kind != 'person'" },
      level: "use",
      idem: "natural",
      emits: ["notification.delegate_changed"],
      tool: "meta",
    }),
    read(
      "notifications.delegate.resolve",
      "Walk a person's delegate chain for an item and return the first holder who can act on it (access evaluated for each)",
      {
        in: { person: t.str(), resource: resourceRef, self: t.opt(t.bool({ description: "Ask the person first, unless they are away" })) },
        out: { delegate: t.opt(t.obj({ kind: t.enm("person", "role"), id: t.str() })), walked: t.int() },
      },
    ),
    write("notifications.push.register", "Register this device push token for the person", {
      in: {
        device: id.device,
        platform: t.enm("ios", "android", "mac", "windows", "web"),
        token: t.str({ minLength: 1 }),
        key: t.opt(t.str({ minLength: 43, maxLength: 43 })),
      },
      out: { registered: t.bool() },
      level: "use",
      emits: ["notification.push_registered"],
      audit: "none",
      offline: "online",
      tool: "meta",
    }),
    read("notifications.push.server", "Where a phone gets its ticket", {
      in: {},
      out: { url: t.opt(t.str()), server: t.opt(t.str()) },
    }),
    write("notifications.push.unregister", "Remove this device push token", {
      in: { device: id.device },
      out: { removed: t.bool() },
      level: "use",
      tool: "meta",
      offline: "online",
    }),
    read(
      "notifications.digest.collect",
      "Gather digest-level items for a person and period (input to the While you were away digest)",
      {
        in: { person: t.str(), since: t.ts(), until: t.opt(t.ts()) },
        out: {
          items: t.arr(
            t.obj({ kind: kindKey, title: t.str(), at: t.ts(), subject: t.opt(about), count: t.int() }),
          ),
        },
      },
    ),
  ],
  settings: [
    setting(
      "notifications.email_backstop",
      "person",
      "Notifications",
      "Email me once if an approval waits 4 hours",
      t.bool(),
      true,
    ),
    setting("notifications.alert_replies", "person", "Notifications", "Alert me on replies", t.bool(), false),
    setting(
      "notifications.routines_all",
      "person",
      "Notifications",
      "Also tell me when routines succeed (failures always)",
      t.bool(),
      false,
    ),
    setting(
      "notifications.hand_needs_you_to",
      "person",
      "Notifications",
      "While you are away, hand Needs you to (a person; none leaves it with you)",
      t.nullable(t.str({ examples: ["usr_a1b2c3"] })),
      null,
    ),
    setting(
      "notifications.quiet_hours",
      "person",
      "Notifications",
      "Quiet hours: no sounds or pushes between the two times; Needs you may come through",
      t.obj({
        on: t.bool(),
        from: t.str({ pattern: "^[0-2][0-9]:[0-5][0-9]$", examples: ["22:00"] }),
        to: t.str({ pattern: "^[0-2][0-9]:[0-5][0-9]$", examples: ["07:00"] }),
        needs: t.bool(),
      }),
      { on: false, from: "22:00", to: "07:00", needs: true },
    ),
  ],
  screens: [
    screen("notifications.banner", "shell", "ui:NotificationBanner", {
      slot: "popover",
      q: {
        counts: ["notifications.counts", {}, true],
        list: ["notifications.list", { place: "/state/place", unseenOnly: "/state/unseenOnly" }, true],
      },
      a: {
        seen: ["notifications.mark_seen", { notificationIds: "/state/ids", place: "/state/place" }],
        mute: ["notifications.mute.set", { target: "/state/target", minutes: "/state/minutes" }],
      },
      empty: "Nothing new",
    }),
    screen("notifications.away", "shell", "ui:AwaySheet", {
      slot: "sheet",
      q: { away: ["notifications.away.get", {}, true], delegate: ["notifications.delegate.get", {}, true] },
      a: {
        set: ["notifications.away.set", { until: "/draft/until", delegate: "/draft/delegate" }],
        back: ["notifications.away.clear", {}],
      },
      empty: "You are not away",
    }),
    screen("notifications.settings", "settings", "ui:NotificationSettings", {
      q: {
        rules: ["notifications.rules.get", {}, true],
        mutes: ["notifications.mute.list", {}, true],
        kinds: ["notifications.kinds.list", {}, false],
      },
      a: {
        set: [
          "notifications.rules.set",
          {
            workingHours: "/draft/workingHours",
            emailBackstop: "/draft/emailBackstop",
            mutedAgents: "/draft/mutedAgents",
            mutedChannels: "/draft/mutedChannels",
            mutedRecords: "/draft/mutedRecords",
          },
        ],
        unmute: ["notifications.mute.clear", { target: "/state/target" }],
      },
      empty: "No mutes",
    }),
  ],
});
