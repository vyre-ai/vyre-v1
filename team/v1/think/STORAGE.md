# Connect storage drives and cloud storage (ask 103)

The server side mostly exists. Already live on Settings > Storage and backup: keeping backups in a bucket (S3 style, key from the Vault), a mounted drive or a folder (`ui/src/v2/settings/backups.ts`). Missing: adding cloud folders, and making an outside disk reachable by the server.

## What a person does: Add storage
- **Google Drive, OneDrive, SharePoint, Dropbox**: sign in (existing connection), pick a folder (`mounts.browse`), it appears in Files (`mounts.add`). The provider stays the source of truth.
- **A bucket or folder for backups**: already there. To check at build: a backup is run and read back before the page says it works.
- **A second disk or network folder on the home computer**: for backups only. The server sees just its own folders, so one command on the home points backups at it: `vyre-server backups-to /path`. It keeps the change only after a backup was written there and read back, and asks before using the same disk as the data.
- Not offered: moving where Files themselves are kept. Nothing supports it yet.

## Nothing is lost
- Adding never formats, moves or deletes. Disconnecting a mount leaves the provider's files as they are.
- Moving backups to a new place leaves the old backups where they are.

## Yes and guard
- `mounts.add` and `backup.config_set` already pass the Gate (agents are held; a person's press is the yes). No new rights, no new action.
- Keys stay in the Vault; the page passes only the item's name.

## Joins
1. Storage page: "Add cloud storage" (sign in, pick a folder, it shows in Files).
2. Disk or network folder: `vyre-server backups-to` (built; the page does not show the command yet).
