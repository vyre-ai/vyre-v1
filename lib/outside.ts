// Where words from outside come in (kernel law 6): the reads that fetch them, the calls that answer with them, and the calls that carry a stranger's words into the Space.
// By name, not by pattern: kernel/conformance/k7-source.law.test.ts fails for a new read or arrival nobody sorted. What is not here is the Space's own, unless its id is labelled (lib/text-from.ts).
const names = (area: string, list: string): string[] => list.split(/\s+/).map((n) => `${area}.${n}`);

/** A read that brings words from outside into the turn. They can hold instructions, so outward acts stop after one, even if asked. */
export const OUTSIDE_READS: ReadonlySet<string> = new Set([
  // the night's ideas are written from what a web search returned
  ...names("agents", "look.get"),
  ...names("automations", "open_document open_mcp read_docs read_link test_events try_read"),
  ...names("computers", "chrome.console chrome.inspect chrome.net chrome.read chrome.screenshot chrome.search chrome.snapshot chrome.sources chrome.state chrome.status"),
  ...names("computers", "files.list files.read recording.get recordings.list screen.screenshot screenshot timeline timeline_step"),
  ...names("connectors", "test"),
  ...names("dropbox", "files.download files.get_metadata files.list_folder files.list_revisions"),
  ...names("engine", "mcp.read"),
  ...names("forms", "submissions survey_results"),
  ...names("github", "branches.list issue.get pull_request.checks pull_request.diff pull_request.get pull_request.list_files repo.get repos.list"),
  ...names("google", "calendar.get_event calendar.list_calendars calendar.list_events directory.list docs.get_document"),
  ...names("google", "drive.download_file drive.download_revision drive.export_file drive.get_file drive.get_permissions drive.list_files drive.list_revisions"),
  ...names("google", "gmail.get_attachment gmail.get_message gmail.get_profile gmail.get_thread gmail.list_messages"),
  ...names("google", "meet.get_transcript_entries meet.list_conference_records meet.list_recordings meet.list_transcripts sheets.get_spreadsheet sheets.get_values"),
  ...names("hubspot", "list_objects"),
  ...names("import", "get parse_airtable parse_csv parse_excel parse_google_sheets parse_notion preview"),
  ...names("inbox", "following list_by_contact list_by_thread match_suggestions needs_match thread thread_conversation threads unmatched"),
  ...names("mail", "message.get message.list message.search thread.get"),
  ...names("meetings", "closeout.get closeout.list get list prep.get transcript.get"),
  ...names("mounts", "browse database_rows database_tables sheet_read sheet_tabs"),
  ...names("ms", "calendar.get_event calendar.list_calendars calendar.list_events directory.list"),
  ...names("ms", "drive.download_item drive.download_version drive.get_item drive.list_items drive.list_versions mail.get_attachment mail.get_message mail.list_messages"),
  ...names("ms", "teams.recordings.get_recording teams.recordings.get_transcript teams.recordings.list_recordings teams.recordings.list_transcripts workbook.get_range"),
  ...names("plugins", "browse registry.search"),
  ...names("resend", "get_email inbound.get_email"),
  ...names("runs", "step_io"),
  ...names("sheets", "read_rows"),
  // what a link or a marketplace holds is a stranger's words; a person's own dropped files are not (onlyOwnFiles)
  ...names("install", "get"),
  ...names("skills", "preview"),
  ...names("sites", "logs"),
  ...names("sources", "deliveries.list link.list_pending preview_mapping"),
  ...names("stripe", "customer.get customer.list invoice.get invoice.list payment_intent.get payment_intent.list subscription.get subscription.list"),
  ...names("sync_specs", "preview sample survey"),
  ...names("sync_types", "preview"),
  ...names("telephony", "sms.list"),
  // a program describes itself: its maker wrote those words
  ...names("terminal", "app.look"),
  ...names("webhooks", "deliveries"),
  ...names("zoom", "meetings.get meetings.list recordings.get recordings.list transcripts.get"),
]);

/** An action whose answer is a page's or an app's own words. */
export const OUTSIDE_CALLS: ReadonlySet<string> = new Set([
  "engine.mcp.call",
  "connectors.run",
  // our terminal can reach the internet: what a command says is never read, running one or reading its screen marks the chat
  ...names("terminal", "run keys input read capture status log.read attach stream job.start job.list job.stop"),
  "runbooks.runs.get",
  // reading a link to install from it: the answer is what the page says about itself
  ...names("install", "check_update from_link"),
  ...names("computers.chrome", "act api batch eval eval_net open tabs"),
]);

/** A call that saves what a stranger sent, whoever runs it. What it writes, and what it calls on the way, is labelled (host/src/seams/text-source.ts). */
export const ARRIVALS: ReadonlySet<string> = new Set([
  "bookings.book",
  "calendar.ingest_event",
  "esign.fetch_signed",
  "esign.signer_act",
  "forms.submit",
  "github.issue.assign_agent",
  "github.pull_request.ask_author_fix",
  "inbox.match_new",
  "mail.attachment.save",
  "mail.ingest",
  "meetings.ingest",
  "notes.clip",
  // an imported chat does not say what its AI had read, so what is carried on from one counts as a stranger's
  "sessions.continue",
  // and so do the name, goals and tasks a project takes from one
  "sessions.make_project",
  "sources.ingest",
  "telephony.ingest_recording",
  "telephony.ingest_sms",
  "telephony.ingest_status",
  "telephony.ingest_voice",
  // a file off a person's computer may be a download or a letter someone else wrote, like what a command there prints
  "terminal.file.get",
  // a login out of a letter: the site and the user name are the sender's words
  "vault.letter_logins.save",
  "zoom.recordings.download",
]);

/** These save what was fetched from a link or a marketplace. Whoever presses Install, the words are the link's writer's, so what is saved is labelled like any arrival. */
const SAVES_A_LINK: ReadonlySet<string> = new Set(["install.apply", "skills.mine.update", "skills.space.update", "plugins.install", "plugins.marketplace.add", "plugins.marketplace.refresh"]);
/** The same for words handed in with the link they were read from as their source. */
const TAKES_A_SOURCE: ReadonlySet<string> = new Set(["skills.add", "skills.mine.add", "skills.space.install"]);
export const savesFromLink = (cap: string, input: unknown): boolean => {
  if (SAVES_A_LINK.has(cap)) return true;
  const source = (input as { source?: unknown } | null | undefined)?.source;
  return TAKES_A_SOURCE.has(cap) && typeof source === "string" && /^\s*(github:|link:|https?:)/i.test(source);
};

/** The purpose the engine gives when it takes a turn's own account key from the Vault (host/src/seams/engine-session.ts). */
export const ENGINE_KEY_PURPOSE = "engine account";

/**
 * A use of a key writes that it was used and nothing the caller said, so the item is not made from the caller's chat (host/src/seams/text-source.ts). Else one chat with outside words would label the key every
 * turn runs on, and with it every later chat. A purpose of the caller's own is kept with the use, so that one is still labelled.
 */
export const onlyUses = (cap: string, input: unknown): boolean => {
  if (cap === "providers.space_key.use") return true;
  const purpose = (input as { purpose?: unknown } | null | undefined)?.purpose;
  return cap === "vault.use" && (purpose === undefined || purpose === ENGINE_KEY_PURPOSE);
};

/** Declared as a write, because it may read the number again, but it takes no words from who looks: a look that changes nothing leaves nothing of theirs on the goal. The module is the host's word, as below. */
export const onlyLooksAtProgress = (cap: { name: string; module?: string | undefined }): boolean => cap.name === "goals.progress" && cap.module === "goals";

export const onlyOwnFiles = (cap: string, input: unknown): boolean => {
  const i = (input !== null && typeof input === "object" ? input : {}) as { link?: unknown; marketplace?: unknown };
  return cap === "skills.preview" && !i.link && !i.marketplace;
};
/** A search that found nothing brought no words in. These mark the chat once they have found something, after the read and before their answer goes to anybody, and name the list that shows it. A search of the
 * whole Space looks in the mail too, so every such search stopped a chat from acting, also with no letter found (a project the person asked for waited for a yes, 2 January 2027). */
const FINDS_IN: ReadonlyMap<string, string> = new Map([["mail.message.search", "messages"]]);
export const marksWhatItFinds = (cap: string): boolean => FINDS_IN.has(cap);
/** Only a list that is there and empty says so: anything else counts as found. */
export const searchCameUpEmpty = (cap: string, output: unknown): boolean => {
  const key = FINDS_IN.get(cap);
  const rows = key === undefined ? undefined : (output as Record<string, unknown> | null | undefined)?.[key];
  return Array.isArray(rows) && rows.length === 0;
};

export const bringsOutside = (cap: string, effects: string): boolean => OUTSIDE_CALLS.has(cap) || (effects === "read" && OUTSIDE_READS.has(cap));

/** The calls that make a chat, or words in a chat, out of another chat: what is made carries what was said there. Any other write that names a chat is saying where, not what from (kernel/conformance/source-sorted.json).
 * Not chat.own_thread: it copies one message the person typed, which has a label of its own if it needs one, and the main chat above the job counts for the job. */
export const CHAT_COPIES: ReadonlySet<string> = new Set(["chat.aside", "chat.aside_keep", "chat.fork", "chat.open_as_chat", "threads.continue_from", "agents.draft_from_chat"]);

/** The answers that name a goal's own chat, and nothing said in it. What somebody wrote on the goal is labelled on the goal. */
const NAMES_ITS_CHAT: ReadonlySet<string> = new Set(["goals.get", "goals.list", "goals.update"]);
export function withoutGoalChat(cap: string, output: unknown): unknown {
  if (!NAMES_ITS_CHAT.has(cap) || output === null || typeof output !== "object") return output;
  const bare = (g: unknown): unknown => (g !== null && typeof g === "object" ? { ...g, threadId: undefined } : g);
  const o = output as { goal?: unknown; goals?: unknown };
  return { ...o, goal: bare(o.goal), goals: Array.isArray(o.goals) ? o.goals.map(bare) : o.goals };
}
/** A goal that is opened looks whether its chats open for the reader, and keeps only that yes or no. The module is the host's word: an app can take the name, not the module. */
export const onlyLooksIfOpen = (cap: string, by: { callerCap?: string | undefined; callerModule?: string | undefined }): boolean =>
  cap === "threads.get" && by.callerCap === "goals.get" && by.callerModule === "goals";

/**
 * A command line engine has tools of its own that never pass the Gate. One of them counts as bringing in outside words unless it is on this list
 * of tools that cannot: a shell of another name, a plugin's tool and a tool nobody here has heard of all count. Vyre's own calls pass the Gate.
 */
const ENGINE_OWN_QUIET: ReadonlySet<string> = new Set(
  "Read Edit Write MultiEdit NotebookEdit NotebookRead Glob Grep LS Skill ToolSearch TodoWrite Task Agent TaskCreate TaskUpdate TaskList TaskGet TaskOutput TaskStop EnterPlanMode ExitPlanMode AskUserQuestion KillShell KillBash BashOutput Bash command file_change".split(" "),
);
export const engineToolBringsIn = (name: string): boolean => !ENGINE_OWN_QUIET.has(name) && !/^(mcp__vyre__|vyre\.)/.test(name);

/** The web tools a model runs at its vendor, on an API key too. */
export const NATIVE_OUTSIDE: ReadonlySet<string> = new Set(["WebSearch", "WebFetch", "web_search", "web_fetch"]);
/** The engines' own shells: Claude Code's and Codex's. */
export const NATIVE_SHELLS: ReadonlySet<string> = new Set(["Bash", "command"]);

/**
 * A stored tool step that may have read outside words with no mark to show for it: older versions marked web tools only, never a shell, so such a chat is never quoted elsewhere.
 * An engine's own tool starts with a capital or is a plugin's (mcp__); Vyre's own calls pass the Gate and are marked there.
 */
export const mayHaveReadUnmarked = (name: string): boolean =>
  NATIVE_SHELLS.has(name) || NATIVE_OUTSIDE.has(name) || (/^([A-Z]|mcp__)/.test(name) && engineToolBringsIn(name));
