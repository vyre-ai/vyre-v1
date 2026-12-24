# Mounts (mounts)

Lane L4. Kind module. Version 0.1.0.

Requires: files.

## Capabilities (33)

- [mounts.account_pause](../capabilities/mounts.account_pause.md): The connector stops or restarts everything that syncs as one address; the folders stay
- [mounts.add](../capabilities/mounts.add.md): Mount a Drive, SharePoint, OneDrive, Dropbox, local or GitHub folder into the tree; first sync is a Run
- [mounts.browse](../capabilities/mounts.browse.md): Browse a drive, library, Dropbox folder or repository search to pick what to mount
- [mounts.company_drive](../capabilities/mounts.company_drive.md): Bring the person's own Drive or OneDrive into their Personal folder
- [mounts.database_add](../capabilities/mounts.database_add.md): Connect a Postgres database as a drive; its address comes from a Vault item
- [mounts.database_change](../capabilities/mounts.database_change.md): Change one database row, named by its whole key
- [mounts.database_list](../capabilities/mounts.database_list.md): List the connected databases the caller can see
- [mounts.database_remove](../capabilities/mounts.database_remove.md): Disconnect a database; nothing in the database changes
- [mounts.database_rows](../capabilities/mounts.database_rows.md): Read a page of a database table (outside text)
- [mounts.database_tables](../capabilities/mounts.database_tables.md): List the tables inside a connected database
- [mounts.doc_insert_text](../capabilities/mounts.doc_insert_text.md): Insert text into a mounted Google Doc; refused if it changed meanwhile
- [mounts.doc_replace_text](../capabilities/mounts.doc_replace_text.md): Replace text in a mounted Google Doc itself
- [mounts.editors](../capabilities/mounts.editors.md): Who last edited each mounted file
- [mounts.engine_folders](../capabilities/mounts.engine_folders.md): System: local folders a person mounted, with their paths, for their CLI engine
- [mounts.file_link](../capabilities/mounts.file_link.md): Where a mounted file opens at its provider, and how an agent can edit it
- [mounts.get](../capabilities/mounts.get.md): Read one mount: state, lag, pending changes and conflicts (the sync line of a folder)
- [mounts.history](../capabilities/mounts.history.md): A file's revisions at the provider, newest first, with who saved each
- [mounts.lag](../capabilities/mounts.lag.md): Worst mount lag in seconds and the mounts that are failing
- [mounts.list](../capabilities/mounts.list.md): List mounts the caller can see
- [mounts.local_report](../capabilities/mounts.local_report.md): A device reports changes in a mounted local folder and uploads their blobs (system)
- [mounts.nudge](../capabilities/mounts.nudge.md): System: a provider notice or an open mount asks for a sync
- [mounts.open](../capabilities/mounts.open.md): Open a mounted file, fetching it only if the copy is out of date
- [mounts.pause](../capabilities/mounts.pause.md): Pause syncing of a mount
- [mounts.remove](../capabilities/mounts.remove.md): Remove a mount; keep the files as a plain folder or delete the copy
- [mounts.resolve](../capabilities/mounts.resolve.md): Settle a file changed both sides: keep both or use theirs; deleted there: keep here or discard
- [mounts.restore](../capabilities/mounts.restore.md): Put an earlier revision of a file back as the newest; it goes out like any edit
- [mounts.resume](../capabilities/mounts.resume.md): Resume a paused mount
- [mounts.sheet_append](../capabilities/mounts.sheet_append.md): Add rows under the last used row of a mounted Google Sheet or Excel worksheet
- [mounts.sheet_read](../capabilities/mounts.sheet_read.md): Read cells of a mounted Google Sheet or Excel workbook
- [mounts.sheet_tabs](../capabilities/mounts.sheet_tabs.md): List a mounted Google Sheet's tabs and sizes
- [mounts.sheet_write](../capabilities/mounts.sheet_write.md): Write cells of a mounted Google Sheet or Excel workbook in the provider file itself
- [mounts.sync_now](../capabilities/mounts.sync_now.md): Sync a mount now (a Run); the provider change feed and the folder both move
- [mounts.update](../capabilities/mounts.update.md): Change mount options: server copy or live only, Review changes, read-only pull

## Events (9)

- [folder.mounted](../events/folder.mounted.md): A drive, library, local folder or repository was mounted as a folder
- [mount.conflict](../events/mount.conflict.md): A file changed at the provider while an edit in Vyre waited to go out; nothing was overwritten, and the edit waits in Vyre for the person to keep both or use theirs
- [mount.failed](../events/mount.failed.md): A mount sync failed and needs attention
- [mount.file_sent](../events/mount.file_sent.md): An edit made in Vyre went out to the provider as a new revision (who made it is in by)
- [mount.paused](../events/mount.paused.md): A mount was paused
- [mount.removed](../events/mount.removed.md): A mount was removed
- [mount.resumed](../events/mount.resumed.md): A paused mount resumed
- [mount.synced](../events/mount.synced.md): A mount sync pass finished
- [mount.updated](../events/mount.updated.md): Mount options changed
