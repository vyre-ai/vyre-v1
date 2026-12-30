# Import (import)

Lane L3. Kind module. Version 0.1.0.

Requires: schema.

## Capabilities (26)

- [import.commit](../capabilities/import.commit.md): Write the previewed rows as an import Run; no automations fire unless runAutomations is true
- [import.discard](../capabilities/import.discard.md): Drop a staged import before it is committed
- [import.get](../capabilities/import.get.md): Read one import: state, counts and the file of row errors
- [import.list](../capabilities/import.list.md): History of imports
- [import.parse_airtable](../capabilities/import.parse_airtable.md): Stage the tables of an Airtable base using a key held in the Vault
- [import.parse_csv](../capabilities/import.parse_csv.md): Stage a CSV or pasted CSV text and report its columns with inferred field types
- [import.parse_excel](../capabilities/import.parse_excel.md): Stage the sheets of an Excel file and report their columns
- [import.parse_google_sheets](../capabilities/import.parse_google_sheets.md): Stage the tabs of a Google Sheet the connected account can open
- [import.parse_notion](../capabilities/import.parse_notion.md): Stage a Notion database or an export file using a key held in the Vault
- [import.preview](../capabilities/import.preview.md): Preview an import: rows to create, update or skip, row errors, new fields, and a preview token
- [import.suggest_mapping](../capabilities/import.suggest_mapping.md): Suggest which column feeds which field of a record type, with a confidence for each
- [import.template](../capabilities/import.template.md): A CSV template for a record type: header row and one example row
- [sessions.archive](../capabilities/sessions.archive.md): Move an imported session to the owner Archived list, or back out of it with unarchive
- [sessions.continue](../capabilities/sessions.continue.md): Go on with an imported session in a new Vyre chat; the original is never changed
- [sessions.delete](../capabilities/sessions.delete.md): Remove an imported session from Vyre: its copied transcript is dropped and a later import of the same source session skips it. The original Claude Code or Codex files on the computer are never touched, and a chat continued from it stays and keeps working
- [sessions.file_waiting](../capabilities/sessions.file_waiting.md): Put the chats that came in while there was no license code into their projects. With still no code, nothing changes
- [sessions.get](../capabilities/sessions.get.md): Read an imported session the signed-in person owns, whole or a page
- [sessions.import](../capabilities/sessions.import.md): Copy previewed local Claude Code, Codex, Cowork, Grok or OpenCode chats into immutable owner-private Vyre conversations: the visible words, and each tool call of a reply with a one-line summary and the start of its result (credentials removed)
- [sessions.import_folder](../capabilities/sessions.import_folder.md): Bring the instructions and memory from the owner's computer in as pages, keys cut out: into the project of the repo, or without a repo private to the owner. A page changed in Vyre since stays
- [sessions.learn](../capabilities/sessions.learn.md): What the owner's own AI account understood from the first words of their newest imported chats: what they do, and three or four pieces of work with their chats. Read once and kept until the chats change; dates and counts are Vyre's own
- [sessions.list](../capabilities/sessions.list.md): List the owner's private imported chats; any other Space gives an empty list and personalOnly true. `q` keeps chats with every word in the name or what was said, with that sentence; `projectId` those in that project
- [sessions.make_project](../capabilities/sessions.make_project.md): Make the proposed project from a brought chat: open to its owner only, the chat filed in it as its history, the goals as drafts led by the chosen agent
- [sessions.old_work](../capabilities/sessions.old_work.md): The pieces of work that sessions.learn found in the owner's imported chats, without those they settled. It only repeats what is kept and never asks an AI; outside the Personal Space it is empty
- [sessions.propose_project](../capabilities/sessions.propose_project.md): The owner's own AI reads one brought chat and proposes a project: a name, goals in order, open tasks and files. Nothing is made
- [sessions.rename](../capabilities/sessions.rename.md): Give an imported session a new title in Vyre. Nothing else in it changes
- [sessions.settle_work](../capabilities/sessions.settle_work.md): Leave these imported chats out of the owner's old work: they made a project of it, or do not want to see it

## Events (8)

- [import.completed](../events/import.completed.md): An import finished
- [import.failed](../events/import.failed.md): An import stopped on an error; rows already written stay and the Run can be undone
- [import.started](../events/import.started.md): An import Run began writing rows
- [sessions.archived](../events/sessions.archived.md): An imported session moved to the owner Archived list, or back out of it
- [sessions.continued](../events/sessions.continued.md): An imported archival session was continued in a separate live Vyre chat
- [sessions.deleted](../events/sessions.deleted.md): An imported session was removed from Vyre; the original local files and any chat continued from it stay
- [sessions.imported](../events/sessions.imported.md): A local Codex or Claude Code session was copied into an immutable provenance-marked archive
- [sessions.renamed](../events/sessions.renamed.md): An imported session was given a new title in Vyre; its copied transcript is unchanged
