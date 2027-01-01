# Terminal (terminal)

Lane L2. Kind module. Version 0.1.0.

Requires: nothing.

## Capabilities (38)

- [terminal.app.look](../capabilities/terminal.app.look.md): What an app on the person's computer offers: commands, script words, files, links; no name lists all. Look first, then terminal_run
- [terminal.ask_signin](../capabilities/terminal.ask_signin.md): Ask the person to finish a login in your terminal (gh auth login, a vendor CLI): one sign-in card in the chat; people who may take over see Open terminal and Done, others see who you wait for; your turn waits for Done
- [terminal.attach](../capabilities/terminal.attach.md): Attach to a session as a live stream; the same session an agent used, so Open terminal shows its commands
- [terminal.capture](../capabilities/terminal.capture.md): The screen of a session as tmux draws it, with its colours (escape sequences), the cursor, how much history there is, and whether a program is reading a hidden prompt (secrets already scrubbed)
- [terminal.close](../capabilities/terminal.close.md): Close a session and kill its tmux session
- [terminal.command.allow](../capabilities/terminal.command.allow.md): Let an agent's own command line run one command that asks first (terminal.command.check asks this itself): a person says yes, then the agent runs the same command again
- [terminal.command.check](../capabilities/terminal.command.check.md): May this command of an agent's own command line run now: by the same list, rules and yes as terminal.run (the engine asks before each command; an agent never calls it)
- [terminal.file.allow](../capabilities/terminal.file.allow.md): Let one file be moved that an ask-first terminal rule covers (terminal.file.get and terminal.file.put ask this themselves): a person says yes, then run the same move again
- [terminal.file.get](../capabilities/terminal.file.get.md): Bring a file from the person's computer into Files, only if they asked
- [terminal.file.put](../capabilities/terminal.file.put.md): Put a Vyre file on the person's computer as a new file (never over one), only if they asked
- [terminal.get](../capabilities/terminal.get.md): Read one terminal session: host, state, working folder, last exit code
- [terminal.give_back](../capabilities/terminal.give_back.md): Hand the keyboard of a terminal back to the agent
- [terminal.health](../capabilities/terminal.health.md): Health of tmux and the session relay on the host
- [terminal.input](../capabilities/terminal.input.md): Send keystrokes to a session (a person typing in the terminal tab; output returns as live frames)
- [terminal.interrupt](../capabilities/terminal.interrupt.md): Send Ctrl-C to a session
- [terminal.job.list](../capabilities/terminal.job.list.md): The background jobs of a computer, newest first: running, restarting or ended, restarts and last line; also open ports. Never wakes the computer
- [terminal.job.start](../capabilities/terminal.job.start.md): Keep a command running on your computer as a background job (a server, a watcher, a bot): restarted if it dies, logged, keeps your computer awake (7 idle days at most). Gated like terminal.run
- [terminal.job.stop](../capabilities/terminal.job.stop.md): Stop a background job of your computer; it stays in the list as stopped, with its log
- [terminal.key.allow](../capabilities/terminal.key.allow.md): Let one command use a saved key (terminal.run asks this itself when no rule covers the command): a person says yes, then run the same command again
- [terminal.keys](../capabilities/terminal.keys.md): Press keys in a session as a person at a keyboard does: text, a named key (Enter, Tab, Up, C-c, F5 ...) or a paste as one write, raw through tmux; for a person who holds the keyboard. Never stored or logged: what is typed at a hidden prompt does not reach the stored log, other viewers or the agent
- [terminal.list](../capabilities/terminal.list.md): List terminal sessions you can see, including named leftover scripts
- [terminal.log.list](../capabilities/terminal.log.list.md): The commands of a terminal, newest first, and whether the output of each is still kept (a week after it ended)
- [terminal.log.read](../capabilities/terminal.log.read.md): Part of what one command printed, scrubbed: the last lines, the lines that contain words (with context), or a range of lines; never the whole output
- [terminal.open](../capabilities/terminal.open.md): Open a terminal tab: a named tmux session in your workspace (an agent that names no host gets one in its own workspace, or its parent's when it is a helper), or on your own computer (the device daemon)
- [terminal.open_server](../capabilities/terminal.open_server.md): Open a shell on the Space server (needs server.services; locked state with Ask for access otherwise)
- [terminal.read](../capabilities/terminal.read.md): Read the scrollback of a session (secrets already scrubbed)
- [terminal.rename](../capabilities/terminal.rename.md): Name a session so it can be found and starred (leftover scripts become named sessions)
- [terminal.request](../capabilities/terminal.request.md): Ask the person to run a command themselves (sudo, a login, an interactive install): the chat shows the command, why and its risk, and the person runs it in their terminal, copies it or declines; what it printed comes back to you
- [terminal.resize](../capabilities/terminal.resize.md): Resize the terminal window
- [terminal.risk](../capabilities/terminal.risk.md): What a command can do before it runs: read-only, changes something or destructive, and what your rules say; red always asks
- [terminal.rules.get](../capabilities/terminal.rules.get.md): Your allow, ask and deny rules and the folders the terminal is locked to
- [terminal.rules.set](../capabilities/terminal.rules.set.md): Change your allow, ask and deny rules and the extra folders (a Personal Space terminal is locked to its own folder plus these)
- [terminal.run](../capabilities/terminal.run.md): Run a command in a session and wait for it; secrets only as #Handle.field; output is scrubbed
- [terminal.status](../capabilities/terminal.status.md): Live status of terminals for Home (state and last line read from tmux)
- [terminal.stream](../capabilities/terminal.stream.md): Open a live stream of a session's screen over a WebSocket: changes as they happen, numbered, resumable. Send the ticket as the first message, not in the address. Typing stays terminal.keys
- [terminal.take_over](../capabilities/terminal.take_over.md): Take the keyboard of a terminal: the agent's commands and everyone else's keys are refused until you hand it back. Only the owner of the terminal or an admin can take it from another person
- [terminal.workspace](../capabilities/terminal.workspace.md): An agent's workspace as the Terminal tab shows it: asleep, running, waiting for room (with the line) or not made yet, where it is, whether you may attach and why not; with no machine to run it, one plain line
- [terminal.workspace_list](../capabilities/terminal.workspace_list.md): Everything an agent or a project has open: terminals, background jobs, open ports and browser tabs, each with whose it is, the chat it is for, and why it stays or when it closes. Never wakes a computer

## Events (8)

- [terminal.closed](../events/terminal.closed.md): A terminal session was closed
- [terminal.command_finished](../events/terminal.command_finished.md): A command finished (exit code and duration only, never the command or output)
- [terminal.given_back](../events/terminal.given_back.md): The keyboard of a terminal was handed back to the agent by the person who held it (a hold that ran out after 15 quiet minutes is read as over and emits nothing)
- [terminal.line_matched](../events/terminal.line_matched.md): A line the agent waited for appeared in a running command (terminal.run with untilLine). Names the terminal and the Run only: never the line or any output
- [terminal.opened](../events/terminal.opened.md): A terminal session was opened
- [terminal.renamed](../events/terminal.renamed.md): A terminal session was renamed
- [terminal.rules_changed](../events/terminal.rules_changed.md): A person changed their terminal rules
- [terminal.taken](../events/terminal.taken.md): A person took the keyboard of a terminal (the agent is told, its commands are refused until it is handed back). When it is someone other than the agent's owner, the payload names the agent and its owner so the owner is told in their chat
