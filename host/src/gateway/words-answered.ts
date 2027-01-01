// Which actions the door asks about after an agent read something closed: only those named in CHECKED, which carry words to other readers and have no exact rule of their own (invoke.ts).
// ANSWERED have their own rule, and that one decides. Everything else goes through; what leaves the company is held by the Gate. test/words-answered.test.ts goes red when an action that carries
// text is on neither list and not written down as let through (test/support/words-let-through.ts), so somebody decides when building it.
// Both are about CLOSED words only. For an outside agent that has read a GUEST's words, consult GUEST_ANSWERED (at the bottom) and nothing else.

export const CHECKED: ReadonlySet<string> = new Set([
  "automations.create", "automations.draft.save", "automations.draft.propose", "automations.update", "automations.run", "automations.promote", "automations.templates.use", "automations.packages.import", "automations.make_personal_copy", "automations.connector_share",
  "files.write", "files.save", "files.create", "files.create_many", "files.copy", "files.move", "files.rename", "files.upload_url", "files.folder.create", "files.folder.rename", "files.folder.settings", "files.name_version", "files.comments.add", "files.marks.add", "files.marks.place", "files.markup.save", "folders.create", "folders.rename",
  "documents.fill", "documents.make", "documents.make_pdf", "documents.mark_template", "sync.doc.update", "sync.push",
  "sheets.create", "sheets.add_sheet", "sheets.append_rows", "sheets.update_row", "sheets.upsert_row",
  "records.create", "notes.to_record", "records.update", "records.update_many", "records.bulk_upsert", "records.merge", "records.comments.add", "records.comments.edit",
  "access.share", "access.join_share",
  "sites.artifact_publish", "sites.create", "sites.update", "sites.build", "sites.deploy", "sites.ship", "sites.preview_rebuild",
  "forms.create", "forms.update", "forms.design_set", "forms.fields_set", "forms.choices_set", "bookings.page_create", "dashboard.save", "tv.add", "tv.change", "views.save",
  "huddles.say", "forum.post", "forum.reply", "portal.post",
  "channels.create", "channels.update", "threads.make_channel", "chat.share", "chat.message_person", "chat.start", "chat.handoff", "chat.fork", "chat.helper.start", "engine.swarm.start", "chat.helper.steer", "chat.helper.note",
  "goals.create", "projects.create", "projects.from_channel", "projects.post_update", "projects.update.edit", "projects.overview_edit", "projects.overview_doc.save", "projects.overview_doc.templates.save",
  "calendar.create_event", "calendar.update_event", "calendar.create_calendar", "calendar.update_calendar",
  "agents.create", "agents.update", "agents.instruction.append", "agents.role_line.set", "skills.save", "skills.mine.add", "skills.mine.set", "skills.space.update",
  "schema.apply", "schema.layout.set", "settings.set_space", "spaces.update", "email_builder.create", "email_builder.save",
  // proven by Guard: a colleague who may not open the source read the words there
  "goals.update", "goals.report", "projects.stages.set", "notes.update", "email_builder.snippets.save", "notifications.send", "engine.incident.open", "chat.open_tab", "numbers.suggest", "numbers.type",
  "vault.folders.create", "projects.links.link",
  // the Space AI key account name is read by every member in AI providers
  "providers.space_key.rename",
  "goals.board.add", "goals.mark_stuck", "projects.board.set",
  "meetings.schedule",
  // a meeting's summary and close-out are read by everybody who can open the meeting
  "meetings.set_summary", "meetings.closeout.propose", "meetings.closeout.edit",
  "goals.criteria.set",
  // pages of a project, read by everybody who can open it
  "sessions.import_folder",
  // a step names what the agent works on, and the line that says it is stuck shows those words to the chat's people
  "engine.steps.keep",
]);

// "checks": the action itself refuses words from something that not everyone who will read them may open. "person": what it writes reaches only the person the agent works for, whatever the input.
// Add a line only with a proof that somebody shut out can not read the words.
export const ANSWERED: ReadonlyMap<string, "checks" | "person"> = new Map<string, "checks" | "person">([
  // chat: held to the readers of the chat (modules/chat/handlers/card-check.ts)
  ["chat.edit", "checks"],
  ["chat.make_task", "checks"],
  ["chat.noted", "checks"],
  ["chat.post", "checks"],
  ["threads.close", "checks"],
  ["threads.poke", "checks"],
  ["threads.update", "checks"],
  // automations: held to who can open the automation or the folder (modules/automations/shown-to.ts)
  ["automations.followers.add", "checks"],
  ["automations.groups.create", "checks"],
  ["automations.groups.rename", "checks"],
  ["automations.set_owner", "checks"],
  // an ask for access: the reason is shown only to whoever may open what it was made from (modules/access/handlers/request-note.ts)
  ["access.request", "checks"],
  // templates: held to the whole company (modules/templates/handlers/gallery.ts)
  ["templates.save", "checks"],
  // memory: held to who can open that memory, and what the words were made from is kept with them (modules/memory/read-words.ts)
  ["memory.fact.correct", "checks"],
  ["memory.page.put", "checks"],
  ["memory.remember", "checks"],
  // tasks: one check in front of every action that carries words (modules/tasks/handlers/read-words.ts)
  ["tasks.act", "checks"],
  ["tasks.ask", "checks"],
  ["tasks.assign", "checks"],
  ["tasks.block", "checks"],
  ["tasks.create", "checks"],
  ["tasks.delegate", "checks"],
  ["tasks.followers.add", "checks"],
  ["tasks.links.add", "checks"],
  ["tasks.plan", "checks"],
  ["tasks.submit", "checks"],
  ["tasks.update", "checks"],
  ["tasks.working_notes.set", "checks"],
]);

// The actions that already hold a guest's words back from leaving the guest's chat, for an agent from outside (test/outside-post.live.test.ts). Our own agents are not asked about a guest's words.
export const GUEST_ANSWERED: ReadonlySet<string> = new Set(["chat.edit", "chat.post", "threads.close", "threads.update"]);
