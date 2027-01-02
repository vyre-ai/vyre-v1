// The words of lib/tool-said.ts: which verbs, things and apps a tool name is made of, and the sentences of the most used tools.

/** done, now, and true when the thing after it stays as named ("Looked at tasks"); otherwise it is one ("Added a task"). */
export const VERBS: Readonly<Record<string, readonly [string, string, boolean?]>> = {
  search: ["Searched", "Searching", true], find: ["Searched", "Searching", true], query: ["Searched", "Searching", true],
  list: ["Looked at", "Looking at", true], counts: ["Counted", "Counting", true], check: ["Checked", "Checking", true],
  status: ["Checked", "Checking", true], verify: ["Checked", "Checking", true], test: ["Tested", "Testing", true], validate: ["Checked", "Checking", true],
  get: ["Read", "Reading"], read: ["Read", "Reading"], view: ["Looked at", "Looking at"], preview: ["Previewed", "Previewing"], diff: ["Compared", "Comparing", true],
  create: ["Added", "Adding"], add: ["Added", "Adding"], start: ["Started", "Starting"], open: ["Opened", "Opening"], draft: ["Drafted", "Drafting"],
  update: ["Changed", "Changing"], set: ["Changed", "Changing"], edit: ["Changed", "Changing"], rename: ["Renamed", "Renaming"], move: ["Moved", "Moving"],
  save: ["Saved", "Saving"], write: ["Wrote", "Writing"], upsert: ["Saved", "Saving", true], delete: ["Deleted", "Deleting"], remove: ["Removed", "Removing"],
  erase: ["Erased", "Erasing"], purge: ["Erased", "Erasing", true], restore: ["Restored", "Restoring"], undo: ["Undid", "Undoing"], archive: ["Archived", "Archiving"],
  unarchive: ["Brought back", "Bringing back"], send: ["Sent", "Sending"], post: ["Posted", "Posting"], share: ["Shared", "Sharing"], publish: ["Published", "Publishing"],
  run: ["Ran", "Running"], stop: ["Stopped", "Stopping"], pause: ["Paused", "Pausing"], resume: ["Resumed", "Resuming"], cancel: ["Cancelled", "Cancelling"],
  close: ["Closed", "Closing"], retry: ["Tried again", "Trying again"], approve: ["Approved", "Approving"], decline: ["Declined", "Declining"], reject: ["Rejected", "Rejecting"],
  propose: ["Suggested", "Suggesting"], suggest: ["Suggested", "Suggesting"], assign: ["Assigned", "Assigning"], import: ["Brought in", "Bringing in"], export: ["Exported", "Exporting"],
  upload: ["Uploaded", "Uploading"], download: ["Downloaded", "Downloading"], copy: ["Copied", "Copying"], merge: ["Merged", "Merging"], install: ["Installed", "Installing"],
  connect: ["Connected", "Connecting"], disconnect: ["Disconnected", "Disconnecting"], deploy: ["Published", "Publishing"], apply: ["Applied", "Applying"], build: ["Built", "Building"],
  resolve: ["Resolved", "Resolving"], complete: ["Finished", "Finishing"], invite: ["Invited", "Inviting"], link: ["Linked", "Linking"], unlink: ["Unlinked", "Unlinking"],
  accept: ["Accepted", "Accepting"], unassign: ["Unassigned", "Unassigning"], reset: ["Reset", "Resetting"], confirm: ["Confirmed", "Confirming"],
  configure: ["Set up", "Setting up"], finish: ["Finished", "Finishing"], fork: ["Copied", "Copying"], reply: ["Replied to", "Replying to"], rotate: ["Replaced", "Replacing"],
  pin: ["Pinned", "Pinning"], unpin: ["Unpinned", "Unpinning"], revoke: ["Took back", "Taking back"], request: ["Asked for", "Asking for"], sync: ["Updated", "Updating", true],
};

/** Words of a name that read differently in a sentence. "" leaves it out. */
export const NOUNS: Readonly<Record<string, string>> = {
  mail: "email", good: "", mounts: "connected folders", mount: "connected folder", mcp: "connected app", ai: "AI", crew: "helper", journeys: "journeys", esign: "signature request", ci: "build check",
  changesets: "changes", changeset: "change", vault: "Vault", now: "", bulk: "", many: "", my: "", for: "", of: "", by: "", to: "", as: "", and: "", rev: "version", tv: "TV", env: "setting", db: "database",
  chrome: "Chrome", nodes: "machines", node: "machine", caps: "limits", rbac: "access", taint: "safety mark", schema: "table layout", repo: "repository", repos: "repositories",
};

/** Things that take no "a" and have no plural. */
export const PLAIN: ReadonlySet<string> = new Set(
  ("email access memory history settings status AI Vault Chrome activity usage data work health governance information help presence code output text storage money audio video music mine " +
    "everything members people changes limits settings security safety space identity company overview digest console network search terminal").split(" "),
);

/** Outside apps Vyre has its own tools for. Used only for the person who asked. */
export const APPS: Readonly<Record<string, string>> = {
  google: "Google", ms: "Microsoft 365", github: "GitHub", gitlab: "GitLab", stripe: "Stripe", zoom: "Zoom", dropbox: "Dropbox", hubspot: "HubSpot", slack: "Slack", notion: "Notion", linear: "Linear",
};

/** What everyone in the chat may read, by the first word of Vyre's own tool names. Anything not here reads "Used a tool": add a kind only when a colleague may know it was used. */
export const KINDS: Readonly<Record<string, string>> = {
  mail: "email", email: "email", calendar: "the calendar", records: "records", files: "files", tasks: "tasks", task: "tasks", chat: "a chat", threads: "chats", projects: "projects", automations: "automations",
  goals: "goals", notes: "notes", sites: "a site", chrome: "a page in Chrome", terminal: "commands", git: "code changes", changesets: "code changes", sheets: "sheets", forms: "forms",
};

/** Of the tools below: the ones only the person who asked reads about. */
export const CLOSED: ReadonlySet<string> = new Set([
  "terminal_app", "terminal_file_get", "terminal_file_put", "vault_use", "vault_request", "vault_connect", "memory_search", "memory_propose", "memory_remember", "memory_forget", "memory_quote", "facts_as_of", "use_tool", "message_person", "Skill", "load_skill", "switch_model",
  "steps_keep", "helper_note", "chat_ask", "chat_answer", "task_ask", "task_block", "task_decide", "task_review", "table_rows", "browser_screenshot", "computer_screenshot", "sub_task_model", "models_for_helpers",
]);

/** The most used tools: what the person who asked reads when it is done, and while it runs. */
export const OFTEN: Readonly<Record<string, readonly [string, string]>> = {
  // the agent's own ways of keeping track and talking to others: their names mean nothing to a person
  search_query: ["Searched your workspace", "Searching your workspace"], search_related: ["Looked for related things", "Looking for related things"], search_titles: ["Looked up names", "Looking up names"],
  steps_keep: ["Noted what is left to do", "Noting what is left to do"], helper_note: ["Sent a note about the job", "Sending a note about the job"], chat_ask: ["Asked a question", "Asking a question"], chat_answer: ["Answered a question", "Answering a question"],
  task_ask: ["Asked about the task", "Asking about the task"], task_block: ["Said the task is stuck", "Saying the task is stuck"], task_decide: ["Decided on a task", "Deciding on a task"], task_review: ["Checked a task", "Checking a task"], table_rows: ["Read a table", "Reading a table"],
  browser_screenshot: ["Took a picture of the page", "Taking a picture of the page"], computer_screenshot: ["Took a picture of the screen", "Taking a picture of the screen"], sub_task_model: ["Picked an AI model for a smaller job", "Picking an AI model for a smaller job"], models_for_helpers: ["Looked at which AI models helpers can use", "Looking at which AI models helpers can use"],
  mail_message_search: ["Searched your email", "Searching your email"], mail_message_list: ["Looked at your email", "Looking at your email"], mail_message_get: ["Read an email", "Reading an email"],
  mail_thread_get: ["Read an email conversation", "Reading an email conversation"], mail_draft: ["Drafted an email", "Drafting an email"], mail_send: ["Sent an email", "Sending an email"],
  mail_send_as: ["Sent an email", "Sending an email"], mail_attachment_save: ["Saved a file from an email", "Saving a file from an email"],
  calendar_list_events: ["Looked at your calendar", "Looking at your calendar"], calendar_get_event: ["Looked at your calendar", "Looking at your calendar"],
  calendar_availability: ["Looked for a free time", "Looking for a free time"], calendar_find_time: ["Looked for a free time", "Looking for a free time"],
  calendar_create_event: ["Added an event to your calendar", "Adding an event to your calendar"], calendar_update_event: ["Changed an event in your calendar", "Changing an event in your calendar"],
  calendar_delete_event: ["Removed an event from your calendar", "Removing an event from your calendar"], calendar_respond: ["Answered an invitation", "Answering an invitation"],
  records_query: ["Looked through records", "Looking through records"], records_search: ["Searched records", "Searching records"], records_create: ["Added a record", "Adding a record"],
  records_update: ["Changed a record", "Changing a record"], records_bulk_upsert: ["Saved records", "Saving records"], records_relate: ["Linked two records", "Linking two records"],
  records_history: ["Looked at how a record changed", "Looking at how a record changed"], records_as_of: ["Looked at an older record", "Looking at an older record"],
  schema_describe: ["Looked at which tables there are", "Looking at which tables there are"], tasks_transition: ["Moved a task on", "Moving a task on"], tasks_my_work: ["Looked at tasks", "Looking at tasks"],
  chat_post: ["Wrote in a chat", "Writing in a chat"], chat_thread: ["Opened a thread", "Opening a thread"], message_person: ["Wrote to a person", "Writing to a person"],
  chrome_open: ["Opened a page in Chrome", "Opening a page in Chrome"], chrome_snapshot: ["Looked at a page in Chrome", "Looking at a page in Chrome"], chrome_read: ["Read a page in Chrome", "Reading a page in Chrome"],
  chrome_screenshot: ["Looked at a page in Chrome", "Looking at a page in Chrome"], chrome_inspect: ["Looked at a page in Chrome", "Looking at a page in Chrome"], chrome_search: ["Searched in Chrome", "Searching in Chrome"],
  chrome_act: ["Worked on a page in Chrome", "Working on a page in Chrome"], chrome_batch: ["Worked on a page in Chrome", "Working on a page in Chrome"], chrome_click: ["Clicked on a page in Chrome", "Clicking on a page in Chrome"],
  chrome_type: ["Typed on a page in Chrome", "Typing on a page in Chrome"], chrome_fill: ["Filled in a page in Chrome", "Filling in a page in Chrome"], chrome_upload: ["Uploaded a file in Chrome", "Uploading a file in Chrome"], chrome_wait: ["Waited for a page in Chrome", "Waiting for a page in Chrome"],
  screen_screenshot: ["Looked at the screen", "Looking at the screen"], screen_click: ["Clicked on the screen", "Clicking on the screen"], screen_type: ["Typed on the screen", "Typing on the screen"],
  screen_key: ["Pressed a key", "Pressing a key"], screen_scroll: ["Scrolled the screen", "Scrolling the screen"], screen_wait: ["Waited for the screen", "Waiting for the screen"],
  memory_search: ["Searched memory", "Searching memory"], memory_propose: ["Suggested something to remember", "Suggesting something to remember"], memory_remember: ["Remembered something", "Remembering something"],
  memory_forget: ["Forgot something", "Forgetting something"], memory_quote: ["Read from memory", "Reading from memory"], facts_as_of: ["Read from memory", "Reading from memory"],
  vault_use: ["Used something from the Vault", "Using something from the Vault"], vault_request: ["Asked for something from the Vault", "Asking for something from the Vault"],
  vault_connect: ["Connected an account", "Connecting an account"], read_note: ["Read a note", "Reading a note"], artifact_publish: ["Made a page", "Making a page"], open_tab: ["Opened a tab", "Opening a tab"],
  ask_question: ["Asked a question", "Asking a question"], plan_propose: ["Suggested a plan", "Suggesting a plan"], handoff: ["Handed the work on", "Handing the work on"], journeys_start: ["Started a journey", "Starting a journey"],
  automations_run: ["Ran an automation", "Running an automation"], agents_list: ["Looked at which agents there are", "Looking at which agents there are"], agents_get: ["Looked at an agent", "Looking at an agent"],
  git_status: ["Looked at code changes", "Looking at code changes"], git_diff: ["Looked at code changes", "Looking at code changes"], git_commit: ["Saved code changes", "Saving code changes"],
  terminal_open: ["Opened a terminal", "Opening a terminal"], wait_for: ["Waited for something to finish", "Waiting for something to finish"], switch_model: ["Changed to another AI model", "Changing to another AI model"],
  terminal_app: ["Looked at what an app offers", "Looking at what an app offers"], terminal_file_get: ["Brought a file from your computer", "Bringing a file from your computer"], terminal_file_put: ["Put a file on your computer", "Putting a file on your computer"],
  agents_delete_for_good: ["Deleted an agent for good", "Deleting an agent for good"], chat_open_as_chat: ["Opened it as a chat", "Opening it as a chat"],
  load_skill: ["Read how to do this", "Reading how to do this"], use_tool: ["Used a tool", "Using a tool"], task_submit: ["Handed in the work", "Handing in the work"],
  // the engines' own
  Skill: ["Read how to do this", "Reading how to do this"], ToolSearch: ["Looked for the right tool", "Looking for the right tool"], TodoWrite: ["Updated the plan", "Updating the plan"],
  EnterPlanMode: ["Made a plan", "Making a plan"], ExitPlanMode: ["Made a plan", "Making a plan"], AskUserQuestion: ["Asked a question", "Asking a question"], LS: ["Looked at files", "Looking at files"],
  BashOutput: ["Checked a command", "Checking a command"], TaskOutput: ["Checked on a helper", "Checking on a helper"], KillShell: ["Stopped a command", "Stopping a command"], file_change: ["Edited a file", "Editing a file"],
};

/** Tools whose name says something else than what they do: a look that sounds like a deed, or a deed that sounds like a look. Only the person who asked reads these; everyone else reads the kind. A test compares every sentence with the tool's own mark. */
export const MISNAMED: Readonly<Record<string, readonly [string, string]>> = {
  automations_connect_options: ["Looked at which apps can be connected", "Looking at which apps can be connected"],
  automations_draft_connector: ["Looked at what an app can do", "Looking at what an app can do"],
  automations_test_events: ["Looked at past starts of an automation", "Looking at past starts of an automation"],
  automations_would_run: ["Checked how often an automation would run", "Checking how often an automation would run"],
  chat_ask_suggest: ["Looked for the right agent to ask", "Looking for the right agent to ask"],
  chat_composer_suggest: ["Looked up names for a message", "Looking up names for a message"],
  chat_reply_details: ["Looked at how a reply was made", "Looking at how a reply was made"],
  contacts_resolve: ["Searched contacts", "Searching contacts"],
  email_builder_merge_fields: ["Looked at which fields an email can use", "Looking at which fields an email can use"],
  files_resolve: ["Searched files", "Searching files"],
  import_parse_airtable: ["Read tables from Airtable", "Reading tables from Airtable"],
  import_parse_csv: ["Read a table to bring in", "Reading a table to bring in"],
  import_parse_excel: ["Read an Excel file to bring in", "Reading an Excel file to bring in"],
  import_parse_google_sheets: ["Read a Google Sheet to bring in", "Reading a Google Sheet to bring in"],
  import_parse_notion: ["Read tables from Notion", "Reading tables from Notion"],
  import_suggest_mapping: ["Compared columns with fields", "Comparing columns with fields"],
  import_template: ["Looked at a template for bringing in records", "Looking at a template for bringing in records"],
  inbox_send_options: ["Looked at ways to reach a contact", "Looking at ways to reach a contact"],
  kits_install_sheet: ["Looked at what a kit would install", "Looking at what a kit would install"],
  mcp_connected_link: ["Looked at the address for a connected app", "Looking at the address for a connected app"],
  mounts_file_link: ["Looked at where a file opens", "Looking at where a file opens"],
  runs_preview_undo: ["Looked at what an undo would change", "Looking at what an undo would change"],
  search_resolve: ["Looked at a search result", "Looking at a search result"],
  settings_copy_source: ["Looked at which settings can be copied", "Looking at which settings can be copied"],
  sources_link_list_pending: ["Looked at matches waiting for a person", "Looking at matches waiting for a person"],
  spaces_export_latest: ["Looked at when the last export was made", "Looking at when the last export was made"],
  sync_devices_lag: ["Checked how far devices are behind", "Checking how far devices are behind"],
  sync_entities: ["Looked at what devices keep", "Looking at what devices keep"],
  sync_specs_sample: ["Read a page of an app", "Reading a page of an app"],
  sync_specs_survey: ["Looked at which lists an app has", "Looking at which lists an app has"],
  sync_types_discover: ["Looked at which fields an app has", "Looking at which fields an app has"],
  sync_types_field_history: ["Looked at older values of a field", "Looking at older values of a field"],
  sync_types_log: ["Looked at the update history of an app", "Looking at the update history of an app"],
  sync_types_record_state: ["Checked if a record is up to date", "Checking if a record is up to date"],
  sync_types_replay_conflict: ["Compared ways to settle a conflict", "Comparing ways to settle a conflict"],
  sync_types_schema_changes: ["Looked at new fields in an app", "Looking at new fields in an app"],
  vault_import_parse: ["Read a password file to bring in", "Reading a password file to bring in"],
  goals_criteria_check: ["Marked part of a goal", "Marking part of a goal"],
  inbox_mark_read: ["Marked a conversation as read or unread", "Marking a conversation as read or unread"],
  threads_mark_read: ["Marked a chat as read or unread", "Marking a chat as read or unread"],
  state_read: ["Marked something as read or unread", "Marking something as read or unread"],
  state_read_scope: ["Marked things as read", "Marking things as read"],
  search_index_rebuild: ["Built the search again", "Building the search again"],
  search_recent_record: ["Added something to Recent", "Adding something to Recent"],
  sites_preview_promote: ["Published a site", "Publishing a site"],
  sites_preview_rebuild: ["Built a site preview", "Building a site preview"],
  telephony_send_sms: ["Sent a text message", "Sending a text message"],
  telephony_sms_erase: ["Erased a text message", "Erasing a text message"],
  telephony_sms_list: ["Looked at text messages", "Looking at text messages"],
};
