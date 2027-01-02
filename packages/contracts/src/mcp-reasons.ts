// Why an agent has no tool for an action a person presses, or for one a module calls for itself, and the nearest way on.
// Read by noToolReason (mcp-coverage.ts) ahead of its general rules, so the specific reason wins. The words reach agents:
// name tools and screens that exist, and never a person, item or Space.

const only = (...names: string[]): RegExp => new RegExp(`^(?:${names.map((n) => n.replace(/\./g, "\\.")).join("|")})$`);

/** Sharing, roles and who may do what. */
const ACCESS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    only("computers.internet.get", "computers.internet.set", "computers.internet.off", "computers.internet.test"),
    "The address agent computers go out through, and its login, belong to a person who manages the Space. Ask them to open Compute Manager, Internet address.",
  ],
  [
    only("access.agents_can_call.set"),
    "Whether other agents may ask an agent for help is set by a person who manages it. Read it with access_agents_can_call_get, then ask them to open that agent, Who can use it, and use the switch under Agents.",
  ],
  [
    only("access.make_owner"),
    "Only the owner hands an item to someone else. Ask them to open the item's Share sheet, open the menu beside the person and press Make owner. access_shares_of shows who has it now.",
  ],
  [
    only("access.connector_builder.grant", "access.connector_builder.status"),
    "Whether an assistant may build connectors is a person's decision, since it widens what the assistant can do. Ask them to open the item in Vault and turn on Let your agent build connectors.",
  ],
  [
    only("access.provider_check"),
    "Vyre already applies the Space's AI rules to every turn, so there is nothing to check by hand. If something is held back from this model, say so; a manager sets the rules in Console, AI, What each provider may see.",
  ],
  [
    only("agents.share_class", "agents.assistant_of"),
    "Vyre uses this to decide who may watch an agent's work or act for a person. Use agents_get for an agent you can see, or access_shares_of to read who it is shared with.",
  ],
  [
    only("agents.role_line.replace"),
    "Vyre's own setup uses this to swap a role line it wrote itself. To change an agent's role line use agents_role_line_set.",
  ],
];

/** GitHub, outside connections, keys and drives: the person signs in or says yes. */
const CONNECTIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    only("github.me.connect", "github.me.disconnect"),
    "A person's own GitHub sign-in is theirs to start or end. Ask them to open Settings, GitHub and press Connect GitHub, Reconnect or Disconnect. Do not ask for a token in chat.",
  ],
  [
    only("github.me.status", "github.me.reach", "github.me.usage"),
    "This is the person's own GitHub connection and where it was used, shown to them only. Ask them to look in Settings, GitHub (Where Vyre can work, Used by). For repositories you can use, call github_repos_list.",
  ],
  [
    only("github.me.policy.get", "github.me.policy.set"),
    "What agents may do on a person's GitHub is their own rule, and an agent must not read around it or change it. If a GitHub step is refused or held, ask them to open Settings, GitHub, What agents may do.",
  ],
  [
    only("github.health"),
    "This checks the Space's GitHub app for the people who run the server. If GitHub calls fail, try github_repos_list and tell the person the error; a manager looks in Console, Apps, GitHub.",
  ],
  [
    only("engine.mcp.oauth_start", "engine.mcp.oauth_complete", "engine.mcp.oauth_status"),
    "Signing a remote tool connection in happens in the person's own browser. Ask them to open Vault, the connection's menu, and press Sign in or Reconnect. plugins_connections shows the connections you can see.",
  ],
  [
    only("plugins.connections.policy_set"),
    "Who may add Space connections, and the allow-list, are set by an admin. Ask them to open the connection rules in Vault (Who can add Space connections, Allow-list, Save the list).",
  ],
  [
    only("connections.approve_hosts"),
    "Letting a saved key go to a new address is the connection owner's yes and never an agent's. Ask them to press Allow on the approval card in the chat.",
  ],
  [
    only("plugins.connection.checked"),
    "Vyre records this itself after each call to a connection. Use plugins_connections to read how a connection is doing.",
  ],
  [
    only("mounts.company_drive"),
    "Bringing a person's own Drive or OneDrive into their Personal folder is done by their app when they reach for files, with their sign-in. Ask them to open Files; use files_list to see what has arrived.",
  ],
  [
    only("engine.account.resolve"),
    "Vyre picks which AI account pays for each turn by itself. To change the model use switch_model; which accounts the Space uses is in Console, AI, AI accounts.",
  ],
  [
    only("skills.key_sends"),
    "Vyre reads this to word the approval for a skill that needs a saved key. Ask for the change you want and the person sees on the approval where each key would go.",
  ],
];

/** Redaction and what agents may read of a file: the person decides. */
const FILES: ReadonlyArray<readonly [RegExp, string]> = [
  [
    only("files.agent_access.set", "files.agent_states"),
    "Which files agents may read is set by a person, never by an agent. Ask them to open Files and set Agent access on the folder or file. If you cannot read one, ask with files_ask_to_read.",
  ],
  [
    only("files.marks.list", "files.marks.place", "files.marks.remove", "files.redact.detect", "files.agent_view"),
    "Redaction is the person's screen over a file and can show the words hidden from agents. Ask them to open the file and use Redact for AI or Preview as agent. Read what you are allowed with files_read.",
  ],
  [
    only("files.review", "files.redact.later"),
    "Saying a file is ready for agents, or putting your request aside, is the person's answer. Ask with files_ask_to_read and wait; they press Mark reviewed on the file, or Not now on the request.",
  ],
];

/** Talk, voice and huddles. Keys are pasted by people, sound and calls run on their devices. */
const VOICE: ReadonlyArray<readonly [RegExp, string]> = [
  [
    only("talk.connect", "talk.disconnect"),
    "A person adds or removes their own voice key themself, and it must never pass through a chat. talk_status shows whether Talk is ready and talk_ask_key asks them for one; they can also go to Settings, Your AI, Talk.",
  ],
  [
    only("talk.space.connect", "talk.space.disconnect"),
    "The voice key for everyone in the Space is added or removed by an admin. talk_space_status shows where it stands; ask an admin to open Console, AI, Voice.",
  ],
  [
    only("talk.session", "talk.session_end"),
    "A Talk session is a person's microphone on their own device. Ask them to press the mic in the chat if they want to speak with you, and write your answer as usual.",
  ],
  [
    only("talk.read_aloud", "talk.speak"),
    "Speech is made when a person presses Read aloud on a message, or by a huddle. Write your reply as text and they can listen to it there.",
  ],
  [
    only("huddles.beat", "huddles.signal", "huddles.ice", "huddles.relay_check", "huddles.relay_secret"),
    "These connect people's devices inside a live huddle, and the huddle screen does it. There is nothing to call; if a huddle does not connect, ask the person to leave it and join again.",
  ],
  [
    only("huddles.guest_act", "huddles.guest_view"),
    "These serve a guest who opened a huddle link in their own browser. Those steps are the guest's own, on that page; you cannot join or act for a guest.",
  ],
];

/** Chats, threads and what Vyre writes in them. */
const CHAT: ReadonlyArray<readonly [RegExp, string]> = [
  [
    only("chat.board_line", "chat.connect_line", "chat.crew_line", "chat.rule_line", "chat.waiting_line", "chat.own_thread"),
    "Vyre writes these quiet lines itself when something happens, in its own words. To say something in a chat use chat_post.",
  ],
  [
    only("chat.talk"),
    "Vyre works out where a talk starts and ends when it builds your turn. Use threads_get to read a chat you are in.",
  ],
  [
    only("chat.to_assistant"),
    "This is how a person speaks to their own Assistant from anywhere in the app. To say something to someone or in a chat use chat_post; to ask another agent for help use crew_message.",
  ],
  [
    only("chat.agent_dm.mute"),
    "Muting agent messages for a day is the reader's choice about agents, so no agent may set or lift it. They press Mute agent messages from that person for today in the message's menu.",
  ],
  [
    only("chat.note_offer.answer"),
    "Saving or dismissing an offered note is the person's answer on the card (Save or Not now). If they ask you to keep something as a note, use notes_create.",
  ],
  [
    only("chat.transcript.summary"),
    "Vyre keeps this summary to hand a chat to another engine or to open it quickly. Use threads_get to read the chat.",
  ],
  [
    only("threads.set_reach"),
    "Who can read a project's thread is a person's choice and agents are refused. There is no button for it in this app yet; tell them so, and do not try to get the same effect another way.",
  ],
  [
    only("threads.assign_project", "threads.fold", "threads.promote", "threads.settle_replies"),
    "Vyre tidies old chats and reply chains with these by its own rules. To move one chat to a project use threads_move.",
  ],
  [
    only("threads.answers_at"),
    "The Routines page asks this to show where an alarm will answer. A routine you save answers where it was set; agents_routines_list shows the routines there are.",
  ],
  [
    only("home.opened", "home.page"),
    "The app calls these as a person opens a screen, to mark it read and load it in one go. Read what you need with threads_get or tasks_my_work.",
  ],
  [
    only("home.undo_item"),
    "Undo on the While you were away digest is the person's own press. If they ask you to reverse something, tell them to press Undo on that line in Home.",
  ],
];

/** The engine's own controls on a chat. */
const ENGINE: ReadonlyArray<readonly [RegExp, string]> = [
  [
    only("engine.swarm.stop", "engine.swarm.get", "engine.swarm.claim"),
    "Stopping a swarm is a person's press and its report arrives in this chat by itself. Ask them to press Stop on it.",
  ],
  [
    only("engine.compact"),
    "Freeing a chat's context is the person's call. If yours is nearly full, ask them to send /compact in this chat, with what to keep after it.",
  ],
  [
    only("engine.checkpoint.set"),
    "How long a turn runs before it stops to ask is a limit on you, so only a person sets it. Ask them to change Long tasks stop and ask you in the AI settings.",
  ],
  [
    only("engine.turn.of_message"),
    "The app uses this to retry a reply or show how it was made. Ask the person to open the reply's More menu and press Details or Retry.",
  ],
  [
    only("engine.crew.workspace"),
    "Vyre makes a teammate's copy of the repository before its first turn. Work in the folder you were started in; engine_crew_status shows the team's jobs.",
  ],
];

/** Goals, tasks and notifications. */
const WORK: ReadonlyArray<readonly [RegExp, string]> = [
  [
    only("tasks.changes"),
    "The Tasks screen shows the person what Vyre put away on its own. To see tasks yourself use tasks_list or tasks_needs_you, and tasks_restore brings one back.",
  ],
  [
    only("tasks.withdraw"),
    "Withdrawing an open request is for the person who owns the work, and Vyre does it when the source stops. If your request is no longer needed, say so in the chat and ask them to withdraw it.",
  ],
  [
    only("goals.budget_card", "goals.of_task", "goals.pending_raise", "goals.project_budgets", "goals.quiet_until"),
    "Vyre's budget and quiet hour checks use these for goals. Read a goal you can see with goals_get; if a step was refused for budget, the goal's owner has a card to decide it.",
  ],
  [
    only("notifications.act"),
    "This is a person pressing Allow or Don't allow on their own notification, so no agent may answer for them. Wait, or remind them in the chat that the request is open.",
  ],
  [
    only("notifications.urgent_words.get", "notifications.urgent_words.set"),
    "Which words count as urgent is each person's own rule for what reaches their phone, so agents neither read nor set it. If they ask, tell them there is no screen for changing it in this app yet.",
  ],
];

/** Bringing in chats from other tools: the owner reads and chooses. */
const IMPORT: ReadonlyArray<readonly [RegExp, string]> = [
  [
    only("sessions.import_folder"),
    "Bringing folder instructions in from a computer needs the owner to look at them and confirm on that computer. Ask them to open Settings, This device on it and use Bring your sessions.",
  ],
  [
    only("sessions.learn", "sessions.old_work", "sessions.settle_work"),
    "This is the owner's own view of the work found in their imported chats. Ask them to check it on Home; use threads_list for chats you can open.",
  ],
  [
    only("sessions.propose_project", "sessions.make_project"),
    "Turning a brought chat into a project is the owner's choice. Ask them to open that chat and press Make a project.",
  ],
  [
    only("sessions.delete"),
    "Removing an imported chat is the owner's decision, and there is no button for it in this app yet. Tell them so; the original files on their computer are never touched.",
  ],
  [
    only("sessions.file_waiting"),
    "The app files imported chats into projects by itself once there is a license code. If chats are still unfiled, ask the person to open the app in their Personal Space.",
  ],
];

/** Automations, web requests and Vyre for Chrome. */
const AUTOMATIONS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    only("automations.http_read", "automations.http_send"),
    "These run an automation's HTTP request step with a key from the Vault, so a chat cannot call them. Put the step in a draft with automations_draft_propose for a person to approve.",
  ],
  [
    only("automations.watches.save"),
    "A new page watch is started by the person in Vyre for Chrome. Ask them to add it there; automations_watches_list shows the watches and automations_watches_report records what you find.",
  ],
  [
    only("automations.watches.check", "automations.watches.remove"),
    "Checking now, pausing or removing a watch is the person's press. Ask them to open Automations, Watching and use Check now or Remove. automations_watches_list shows the watches.",
  ],
  [
    only("notes.clip"),
    "Clipping a page takes what a person is looking at in their own Chrome, so they press it in Vyre for Chrome. To keep text you already have, use notes_create.",
  ],
  [
    only("journeys.migration_state", "journeys.stage_since"),
    "The pipeline screens ask this to draw a banner or a board card. Read the records themselves with the records tools; if a move onto a pipeline failed, ask the person to press Retry on its banner.",
  ],
];

/** Memory. */
const MEMORY: ReadonlyArray<readonly [RegExp, string]> = [
  [
    only("memory.find_by_subject"),
    "This gathers every fact about one subject for a person's export or erase, past what a turn needs. Use memory_search for what you are allowed to recall.",
  ],
  [
    only("memory.chat_learning.get"),
    "A chat that is not remembered says Not remembering this chat on screen. memory_chat_learning_set changes it when the person asks.",
  ],
];

/** Running the server: health, backups, logs. */
const SERVER: ReadonlyArray<readonly [RegExp, string]> = [
  [
    only("health.disk_space", "health.disk_encrypted", "computers.health"),
    "This is one probe of the server for the people who run it. health_status gives the overall answer; a manager sees details in Console, Computers (Diagnostics, or Agent computers).",
  ],
  [
    only("backup.health"),
    "The Console shows the age of the last good backup to managers. Use backup_list to see the backups there are.",
  ],
  [
    only("backup.restore"),
    "Restoring replaces the Space's data, so only a person does it. Use backup_restore_preview to show what it would change, then ask a manager to open Console, Data, Backups and press Restore.",
  ],
  [
    only("network.endpoints"),
    "The app reads this to choose how to reach the server. A manager sees the addresses in Console, Computers, Servers, Address and network; health_status says whether the server is well.",
  ],
  [
    only("reports.send_to_vyre"),
    "Sending a problem report to Vyre leaves the server, so a person does it. Ask them to open Report a problem and check what would be sent.",
  ],
  [
    only("logs.client_upload", "devices.touch"),
    "The person's device sends this about itself while the app is open. There is nothing for you to do; devices_list shows the devices you may see.",
  ],
  [
    only("console.assistant_context_set"),
    "The Console tells Vyre which page the person is on as they move around. Ask them to open the page they mean and then ask you there.",
  ],
  [
    only("spaces.mine"),
    "The app's Space switcher reads this. Use spaces_switcher for the Spaces you may name.",
  ],
];

export const NO_TOOL_REASONS: ReadonlyArray<readonly [RegExp, string]> = [
  ...ACCESS,
  ...CONNECTIONS,
  ...FILES,
  ...VOICE,
  ...CHAT,
  ...ENGINE,
  ...WORK,
  ...IMPORT,
  ...AUTOMATIONS,
  ...MEMORY,
  ...SERVER,
];
