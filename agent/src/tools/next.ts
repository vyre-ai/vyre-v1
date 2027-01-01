// After a list or a search, the tool to read one item is named in the result and listed at once, so the model does not search for it. The hint is derived for the usual pair (X_list, X_search or
// X_query, then X_get) and spelled out where the names differ. agent/tests/tools.next.test.ts checks that every name here is a real tool.
export const NEXT_READS: Readonly<Record<string, readonly string[]>> = {
  inbox_list_by_thread: ["inbox_thread", "mail_thread_get"],
  inbox_thread: ["mail_thread_get"],
  mail_message_search: ["mail_message_get", "mail_thread_get"],
  calendar_list_events: ["calendar_get_event"],
  tasks_my_work: ["tasks_get"],
  tasks_needs_you: ["tasks_get"],
  tasks_list: ["tasks_get"],
  goals_list: ["goals_get", "goals_progress_read"],
  projects_list: ["projects_get"],
  vault_items_list: ["vault_item_get"],
  records_query: ["records_get", "records_history"],
  files_list: ["files_read", "files_get"],
  crew_list: ["crew_message"],
  automations_list: ["automations_get", "runs_list"],
  runs_list: ["runs_get"],
  agents_list: ["agents_get"],
  memory_search: ["read_note"],
  chat_search: ["chat_message_get", "chat_messages_list"],
  // its hits can be chats: reading one is the next step, and Cy's first try to read an older chat was refused as "not loaded"
  search_query: ["chat_message_get", "chat_messages_list"],
  channels_list: ["channels_get"],
  sites_list: ["sites_get"],
  meetings_list: ["meetings_get"],
  notes_search: ["notes_get"],
};

/** The tools to read one item of what this tool returned, by name; the caller keeps those that exist and are offered. */
export function nextReads(tool: string): readonly string[] {
  const named = NEXT_READS[tool];
  if (named) return named;
  const m = /^(.*)_(?:list|search|query)$/.exec(tool);
  return m ? [`${m[1]}_get`] : [];
}

/** A mail read that shows files hands over the tool that saves them: it is in no short list, and a model asked to "put these in her folder" did not think to search for it. */
export const SAVE_FILES_TOOL = "mail_attachment_save";
export const SAVE_FILES_NEXT = `To put one of these files in a folder, call ${SAVE_FILES_TOOL} with messageId, attachmentId and folderId. It is ready now; if it is not in your tool list, call it with use_tool.`;

/** The same for a letter with a login in it: an agent that did not know the tool told its person that it may not take a password out of an email. */
export const SAVE_LOGIN_TOOL = "vault_letter_logins_save";
export const SAVE_LOGIN_NEXT = `There is a login in this mail. When the task needs it, call ${SAVE_LOGIN_TOOL}: it saves the login without you copying the password, and asks the person if a yes is needed. Do not ask them to type it, and never say or pass on the password. If a form for this login already waits in this chat, give its request id as form. It is ready now; if it is not in your tool list, call it with use_tool.`;
export const SAVE_LOGIN_CONNECTED = "For this mail also give app (google or microsoft), and the same connectionId, and as when you used it.";

/** Did this read return a mail with a file on it? */
export function hasMailFiles(cap: string, output: unknown): boolean {
  if (cap !== "mail.message.get" && cap !== "mail.thread.get") return false;
  const o = output as { attachments?: unknown[]; messages?: { attachments?: unknown[] }[] } | null;
  return Boolean(o?.attachments?.length || o?.messages?.some((m) => m.attachments?.length));
}
