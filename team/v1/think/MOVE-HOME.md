# Move the home to another computer (asks 101, 616)

## What a person does
1. Settings > Computers > "Make this the main computer" on another computer (or add one first).
2. The page says what will happen, and shows one line to paste on the old home: `vyre-server move <user>@<new computer>`.
3. It checks the new computer, then asks for a typed yes before anything stops.
4. It moves, checks, and asks a second time: "Open the new one. Is it all there?" Yes keeps it. No goes back.

A true one-press move needs a helper on the host that can stop the server; the server cannot stop itself and carry on. Not in this version.

## Steps of the command (all on parts that exist: backup, restore, install)
1. Check: SSH works, Linux or Mac with Docker, free disk at least twice the data, no Space there already. Any no: stop here, nothing changed.
2. The same version of Vyre, with the same address settings, is already installed on the new computer. The command checks this and does not install anything.
3. Person types yes.
4. Stop the old home, then back it up (`backup_data` with BACKUP_KEEP_STOPPED=1). Nothing can be written after the copy, and the two never run together.
5. Copy the file, compare its sha256 on both sides, mark the old home as moved, then `vyre-server restore` on the new one (checks the file and its databases, starts, checks health).
6. Any failure: stop the new one, take the mark off, start the old one. Event numbers and file counts are NOT compared: the sha256 and restore's own checks stand in for that.
7. Second yes. Keep: the mark stays and `vyre-server start` on the old home refuses, saying where it went. Its data is not touched or deleted. No: stop the new one, start the old one. Later way back: `vyre-server move --back` (what was done on the new one since is not brought back).

Every failure and every interrupt (a trap) before step 7 starts the old home again.

## What goes with it
- Data, keys (space/seal.key and the others), web certificate: all inside the backup.
- Address settings from compose.env (not machine-specific ones).
- Relay address: devices pin the Space key, so they follow. TO PROVE on two real servers before this is called done.
- Own domain: the person changes the DNS record; the command shows the new IP and waits for it to answer.

## Risks for guard
- The backup file holds the keys. It goes only over SSH, mode 0600, and the copy on the new computer is removed after step 7 (the one on the old home stays, as all backups do).
- SSH host key is shown and confirmed on first connect. No password is stored.
- The "moved" mark is a guard against accidents, not against an attacker with root.
- Steps the new server runs at start (automations, sends) run before the second yes. Going back after them would lose that record from the old home. The page says so; if guard wants more, the new one needs a held start, which is a bigger change.
- Who may: only a person at a terminal on the old home with root there. No action for agents.

## Joins
1. `vyre-server move` with a test that runs it against a fake second machine, every failure step going back.
2. The button opens the explanation with the line (replaces the sample-only press).
3. One real move between two throwaway servers (needs a second server: ask before any cost).

## After a move that is not kept (guard, 1 Jan)

The new computer gets the same mark as an old home (`copy=1`) before the old one starts again, then is stopped, so a reboot or a late restore cannot start it. It keeps the copy, with the keys, and the screen says so. A second try lifts only that mark, just before its restore. While any mark is on, rollback is refused: an older release would not read it.
