// What a stranger can start, and what their words may not do (lead 12 Nov, runs-as review pass 3). An Automation's Run is "from outside" unless its trigger is one only people in the Space
// press or a clock sets: everything else (an email, a form, a webhook, a chat message, a record or a spreadsheet row someone else changed, a meeting transcript, a CI check, a journey stage, and any
// trigger added later) carries text someone outside may have written. Such a Run's task thread is marked (the engine's task baton writes "automation:<automationId>:<person>"), its brief fences the
// trigger and inputs as data, and the capabilities below are held for a yes when an agent calls them in that thread: they give someone access, or keep the stranger's words for later turns.

/** Triggers only people in the Space or a clock set. Every other trigger is from outside, including ones added later. */
export const INTERNAL_TRIGGERS: ReadonlySet<string> = new Set(["schedule", "manual", "button"]);
export const isOutsideTrigger = (trigger: string | undefined): boolean => !INTERNAL_TRIGGERS.has(trigger ?? "");

/** How a card and a brief name a trigger, in plain words. */
const TRIGGER_WORDS: Readonly<Record<string, string>> = {
  email_received: "email",
  form_submit: "form",
  webhook: "webhook",
  chat_message: "chat message",
  record_change: "record change",
  spreadsheet_row: "spreadsheet row",
  meeting_transcript_ready: "meeting transcript",
  ci_check: "CI check",
  journey_stage_entered: "journey stage",
  journey_stage_left: "journey stage",
  happening: "something that happened",
  agent_run: "started by an agent",
};
export const triggerWords = (trigger: string | undefined): string => TRIGGER_WORDS[trigger ?? ""] ?? "outside trigger";

/** The mark on an outside-started Run's task thread, and on any thread its agent starts from there: "automation:<automationId>:<trigger>:<person the work acts for>". */
export const AUTOMATION_MARK = "automation:";
export const automationMark = (automationId: string, trigger: string, person: string): string =>
  `${AUTOMATION_MARK}${automationId}:${trigger}:${person}`;
/** The automation and trigger a mark names, or null. */
export function readAutomationMark(source: string | undefined): { automationId: string; trigger: string } | null {
  const m = /^automation:(aut_[a-z0-9]+):([a-z_]*):/.exec(source ?? "");
  return m ? { automationId: m[1]!, trigger: m[2]! } : null;
}

/**
 * Everything that gives somebody access. Held with act "approve" when an agent calls one in a chat that holds a stranger's words, however they came in (a file, a mail, a web page, an
 * Automation), also after a person has written since: the words are still there. A standing allow does not skip it (host/src/daemon/gate-hook.ts). A chat without such words is as before.
 */
export const GIVES_ACCESS: readonly string[] = [
  "access.share",
  "access.grants.update",
  "access.groups.add_member",
  "access.audience_set",
  "access.requests.approve",
  "access.roles.assign",
  "access.actors.create",
  "access.groups.create",
  "access.groups.defaults_set",
  "vault.share",
  "files.share",
  "chat.share",
  "notes.share",
  "members.invites.create",
  "members.invites.extend",
  "members.join_link.create",
  "members.join_requests.approve",
  "members.reactivate",
  "projects.members.set",
  "skills.share",
  "skills.grant",
  "portal.account_create",
  "portal.file_link",
  "portal.post",
  "webhooks.create",
  "webhooks.update",
  "memory.page.set_visibility",
  "sites.publish",
  // the outer call, so nothing is half done before the card (a nested share inside these is not held on its own)
  "threads.members.add",
  "channels.members.add",
  "threads.add_agent",
  "changesets.review_externally",
  "access.exceptions.set",
  "access.policies.set",
  "access.policies.reset",
  "access.roles.create",
  "access.roles.update",
  "access.roles.apply",
  "access.make_owner",
  "access.actors.update",
  "access.actors.set_engineer_mcp",
  "access.agents_can_call.set",
  "access.connector_builder.grant",
  "access.labels.set",
  "access.automation_senders",
  "spaces.transfer_ownership",
  "agents.set_owner",
  "agents.set_chief",
  "automations.set_owner",
  "notes.set_owner",
  "agents.visibility.set",
  "files.agent_access.set",
  "google.drive.share_file",
  "ms.drive.share_item",
  "views.publish",
  "views.share_external",
  "forms.publish",
  "forms.link_create",
  "kits.publish",
  "meetings.closeout.share",
  "projects.share_out",
  "sites.password_set",
  "sites.staging_password_set",
  "sites.signin_link",
  "channels.agents.add",
  "channels.update",
  "threads.invite_guest",
  "threads.make_channel",
  "members.join_link.rotate",
  "mail.auto_connect_members",
  "google.dwd.map_member",
  "google.dwd.connect_all",
  "google.dwd.sync_members",
  "ms.consent.map_member",
  "ms.consent.connect_all",
  "ms.consent.sync_members",
  "engine.subscription_share.set",
  "automations.connector_share",
  "connections.approve_hosts",
  "automations.key_hosts.allow",
  "vault.export_env",
  "vault.items.export_mine",
  "vault.requests.fulfil",
  "vault.item.move",
  "vault.folders.update",
  "network.peer_allow",
  "network.my_computer_approve",
  "network.server_approve",
  "network.server_join_code",
  "identity.pair_create",
  "identity.scan_start",
  "mcp.oauth.allow",
  "memory.promotion.approve",
  "gate.allow.set",
  "gate.grants.set",
  "access.join_share",
  "members.invites.guest",
  "identity.link_account",
  "plugins.connection.update",
  "mail.mailbox.set_privacy",
  "memory.promote",
  "google.directory.import",
  "ms.directory.import",
  "portal.link_record",
  "files.marks.remove",
  "files.folder.settings",
  "files.review",
];
/** Calls that give access only sometimes: held, in the same chats, when the named gate condition says so. A copy into a folder more people can read is a move by another name. */
export const GIVES_ACCESS_WHEN: Readonly<Record<string, string>> = {
  "files.copy": "files.move_widens",
  "files.move": "files.move_widens",
  "documents.fill": "files.save_widens",
  "documents.make": "documents.make_widens",
  "documents.make_pdf": "files.save_widens",
  "mail.attachment.save": "files.save_widens",
  "zoom.recordings.download": "files.save_widens",
  "files.restore": "files.restore_asks",
  "files.folder.restore": "files.folder_back_asks",
  "records.restore": "records.back_asks",
  "files.folder.move": "files.move_widens",
  "folders.move": "files.move_widens",
  "folders.place": "folders.place_widens",
  "threads.move": "threads.move_widens",
  "channels.create": "channels.opens_access",
  // a page only its person can see reaches nothing outside and asks nothing; one other people can see waits
  "sites.artifact_publish": "sites.page_widens",
  "sites.update": "sites.page_widens",
  "tasks.links.add": "tasks.files_private",
  "tasks.update": "tasks.files_private",
};

export const GIVES_ACCESS_SET: ReadonlySet<string> = new Set(GIVES_ACCESS);

/**
 * Held with act "approve" when an agent calls one in a thread whose chain carries an uncleared Automation mark: giving access (above), then keeping words for later.
 * test/automation-content.test.ts checks every name is a capability with its own hold words, so a rename cannot drop one silently.
 */
export const HELD_FROM_AUTOMATION_CONTENT: readonly string[] = [
  ...GIVES_ACCESS,
  // starting another Automation's Run with the stranger's text as its payload
  "automations.run",
  // keeping the stranger's words for later turns
  "automations.create",
  "automations.update",
  "automations.set_enabled",
  "automations.restore_version",
  "automations.templates.use",
  "automations.packages.import",
  "automations.make_personal_copy",
  "agents.create",
  "agents.update",
  "agents.instruction.append",
  "agents.team.set",
  "agents.routine.save",
  "agents.routine.delegate",
  "channels.agent_watch.set",
  "goals.create",
  "goals.update",
  "goals.plan",
  "threads.agent.create",
  "threads.outside_agent.add",
  "hooks.set",
  "install.from_link",
  "skills.save",
  "skills.mine.add",
  "skills.mine.remove",
  "skills.mine.set",
  "skills.mine.update",
  "skills.add",
  "skills.space.install",
  "plugins.agent_template.use",
  "plugins.allow.set",
  "plugins.config.set",
  "plugins.connection.add",
  "plugins.connection.add_mine",
  "plugins.connection.checked",
  "plugins.connection.forget",
  "plugins.connection.remove",
  "plugins.connections.policy_set",
  "plugins.install",
  "plugins.marketplace.add",
  "plugins.marketplace.refresh",
  "plugins.marketplace.remove",
  "plugins.set_enabled",
  "plugins.uninstall",
];
export const HELD_FROM_AUTOMATION_SET: ReadonlySet<string> = new Set(HELD_FROM_AUTOMATION_CONTENT);

/**
 * Capabilities whose call makes a new thread for the work (a task, a helper, a crew job, a chat or channel it starts). Only these carry the Run's mark onto a thread, and only onto a thread made
 * by that very call: a read that names threads (a task or chat list, a search) never marks anything (runs-as review pass 4b). test/automation-content.test.ts checks every capability that
 * announces a new thread or task is here or in NOT_CARRYING, so a new one cannot be forgotten silently.
 */
export const CARRIES_MARK: ReadonlySet<string> = new Set([
  "tasks.create",
  "tasks.plan",
  "tasks.ask",
  "tasks.block",
  "chat.start",
  "chat.helper.start",
  "chat.aside",
  "chat.fork",
  "chat.handoff",
  "chat.thread",
  "channels.create",
  "threads.make_channel",
  "engine.crew.start",
]);
/** Capabilities that announce a thread but do not carry the mark, and why. */
export const NOT_CARRYING: Readonly<Record<string, string>> = {
  "chat.message_person":
    "a direct message to a teammate, which may reuse their existing chat; a post into another chat does not mark it (lead 12 Nov)",
  "channels.home_join": "joins the Space's home channel, which other people use",
  "projects.open_task_thread": "opens the thread of a task that already exists",
  "threads.start": "starts a thread for the person it acts for; a task or a project it names already exists, and the mark is carried by what makes them",
  "threads.continue_from": "carries on from a message of a thread the caller may already speak in, in the same project",
  "chat.to_assistant": "a person writes to their own Assistant from the screen; agents are refused, and nothing of an automation goes into it",
  "chat.own_thread":
    "only Vyre asks it, for words a person typed on Home; the thread hangs under that main chat, so a mark there counts for it too",
  "threads.main": "a person opens their own main chat with an agent from the screen; agents are refused, and nothing of an automation goes into it",
  "chat.reviewer.check": "only Vyre asks it, for the person who switched the reviewer on; the reviewer hangs under that chat, so a mark there counts for it too",
};
