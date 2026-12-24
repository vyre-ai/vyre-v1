# Files: what is not there yet

Ported from prototypes/next-things (the Files part). Reads are mapped in `live.ts`.

| Missing on the screen | Why | Next |
|---|---|---|
| New folder, rename, move, delete, drop to upload, the right-click menu | not ported yet | files, next piece |
| Live pages opening and drawing their own picture | part of "Live files" | files, later |
| "Waits for your yes" under a file that is held | `files.list` does not say a file is held | files, gate |
| Choosing several at once, sorting by a sentence other than name, date or who | not ported yet | files, next piece |
| Connecting a database from the screen | the approved drawing has no place for it; `mounts.database_add` takes a Vault item | lead, with Skills and Connectors |
| Changing a cell of a database table on the screen | a change goes through `mounts.database_change`, which agents ask for first | files, later |
| MySQL and other databases | only Postgres is read | later, if asked |
