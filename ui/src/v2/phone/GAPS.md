# The phone: what the product cannot answer yet

Slice 1 (Home) has no live map yet: `phone.home` and `phone.say` are answered from `sample.ts`. The phone is a layout over the same data as the desktop; it adds no data layer of its own.

| Query or action | Shape needed | Owner |
|---|---|---|
| `phone.home` cards: one per project with the outcome (a number with its line, steps, or a word), a trajectory, one word for how it stands, one sentence of what is happening | `projects.list` rows with `outcome: { num, of, series? \| steps?, stepAt? \| word? }`, `standing: string`, `now: string`. The desktop's group list (`run.board` projects: id, name, progress line, lead) is the same rows | projects, goals |
| The question that waits on a card, and "Urgent" with its reason | `asks.list` per project: `{ id, q, urgent?: string }`, urgent first | gate |
| Counts in the top line: questions waiting, messages waiting | `asks.count` and `inbox.count` (mail and texts) | gate, inbox |
| Money on a card, only above zero | the cost ledger total per project, `"$212 of $600"` when a budget is set (L59) | runs |
| Away since | `presence.away?: { since }` | host |
| Say in the composer | `phone.say { text }` routed to the lead agent of the project in view, or to Home's assistant | agents |

## Slice 2: threads and a thread

| Query or action | Shape needed | Owner |
|---|---|---|
| `phone.threads { id }`: a project's threads | `threads.list { projectId }` rows: `{ id, name, who: string[], line, movedAt, state: 'needsYou' \| 'active' \| 'done', question?, askIds: string[], urgent? }` (the desktop's thread list, r24-threads) | threads |
| `phone.thread { id }`: one thread's messages | `threads.messages` of one thread: kinds day, message, since, note (settled, with body), quiet (opens a thread), handover, subagents; the pinned `ask` of the thread | threads |
| `phone.newThread { project }` | `threads.create { projectId }` returning the new thread id | threads |
| Straight in | `straightTo` is derived (exactly one thread needs the person); the desktop must say the same rule | threads |
| `phone.say` with a thread | a message into one thread of a project | threads, agents |
| Not in this slice: evidence cards, thinking, hearts, reply quotes, receipts, the room's capsule state sheet | per the prototype's rooms; each is a message kind or a sheet of its own | threads |

## Slice 3: the ask, the lock screen, Away

| Query or action | Shape needed | Owner |
|---|---|---|
| `phone.asks`: every ask waiting, in reading order | `asks.list` rows: `{ id, by, projectId, projectName, question, urgent?, evidence?: { title, summary, body? }, more: string[], reach: { self?, asked?: { who, text }[], wait?, cost?, rule? }, choices: { name, does, suggested? }[], doneLine }`; urgent first, then by the cost of waiting | gate |
| `phone.approve { id, choice }` | the gate's answer to a held act with the chosen option; returns the line to show | gate |
| `phone.reply { id, text }` | the person's words back to whoever asked, ask stays open for them | gate, agents |
| `phone.reject { id }` | decline a held act | gate |
| `phone.lock { away }` | the lock screen's one grouped notification: urgent lines `{ id, title, why, where, decide }` and one ask when not away; the live line; what was settled from here | notifications |
| Urgent | a typed reason on an ask: send window closing, key expiring today, a person mentioning you | gate |
| `phone.home` catch-up | `{ needs (three, urgent first), more, done: { id, text, undone }[], changed: string[] }` while away; Away since from presence | host, notifications |
| `phone.undoDone`, `phone.catchRead` | undo something done while away; mark the catch-up read | runs, host |

## Slice 4: the account sheet

| Query or action | Shape needed | Owner |
|---|---|---|
| `phone.account` | `identity.me`: name, email, picture; `spaces.list`: `{ id, name, current }[]` | identity, spaces |
| `phone.switchSpace { id }` | `spaces.switch`; switching is a move, so Back returns to the space you came from | spaces |
| `phone.setAway { away }` | a presence state, `presence.set { away }`; Away turns on after 15 minutes when set so in Settings; it ends only here, never by opening the app | host, notifications |
| `phone.signOut` | `identity.sign_out` for this device | identity |
| Rows Team, AI accounts, Skills & Connectors, Customize, Settings | open other screens through onOpen; no data of their own | shell |

## Slice 5: Settings

| Query or action | Shape needed | Owner |
|---|---|---|
| `phone.settings` | the Settings page and every sheet under it as data: sentences with pressable words (`{ w, to \| choice \| sub \| toggle \| act }`), a part per area (Northwind, Computers, Storage and backup, AI accounts, Email and texts, Approvals, Team, Audit log, Profile, Notifications, Security), the choices of each word. The desktop's settings pages (`settings.list`, `settings.pages`) are the same facts; the sentences are built from them | settings |
| `phone.setSetting { id, value }` | `settings.set` for a choice, or a switch as `on` / `off` | settings |
| `phone.settingsAct { id }` | one thing a word offers: Renew a key, copy an invite link | integrations, members |
| Parts not drawn in full | Computers (add a server with setup progress), Storage (add storage), Team (roles per person as words, invite), Audit (earlier days) are shorter than the desktop's panels, as in the prototype | settings |
| Make it yours | Customize opens its own screen (`onOpen customize`); not in this slice | customize |

## Mail and texts

| Query or action | Shape needed | Owner |
|---|---|---|
| `phone.mail { channel }` | `mail.today` / `texts.today`: counts (arrived, answered by the lead, filed), the messages that need the person `{ id, who, org, subject, waited, summary, why, thread[], draft, amber?, stuck? }`, and what was answered `{ id, who, subject, said, when, question, reply }`. The desktop's mail page is the same data | mail, texts |
| `phone.mailSend`, `phone.mailUnsend`, `phone.mailLeave` | send the draft (held ten seconds, so Undo works), take it back, leave it for later and bring it back | mail |
| Filed list | the filed messages by kind, to open from "13 filed" | mail |
| Rules as sentences, Today | the desktop's mail rules and Today panels are not drawn on the phone yet | mail |


## Running (automations)

The phone reads the desktop board query (`run.board`) with the same live map and the same sample entry, so its gaps are the run surface's (`ui/src/v2/run/GAPS.md`). The phone adds none. Failure notes are one sentence here; the desktop's expanded repair and sleep details are not drawn.

## Skills & Connectors

| Query or action | Shape needed | Owner |
|---|---|---|
| `phone.knows` | one list of skills and connectors: `{ id, kind, name, state: 'Draft' \| 'Testing' \| 'Active' \| 'Outdated' \| 'Archived', by, description, steps? \| tools?: { name, effect: 'reads' \| 'changes' \| 'sends' \| 'spends', on }[], requires[], sharedWith, usage, versions[], review?: { kind: 'suggest' \| 'draft', by, line, diff? }, outside?: { says } }`. The desktop's Skills & Connectors place reads the same | skills, connectors |
| `phone.knowReview { id, c }` | Accept or Reject a suggested change; Save, Edit, Dismiss a proposed skill; Allow once or Don't allow an outside connector | skills, gate |
| `phone.knowTool`, `phone.knowShare`, `phone.knowRestore` | tool on and off; who may use it (me, Priya, a project, everyone: an authority change when widened); restore a version | skills, connectors |

## The project's browser and terminals

| Query or action | Shape needed | Owner |
|---|---|---|
| `phone.work { id }` | the project's open tabs: `{ id, name, agent, kind: 'browser' \| 'terminal', asleep, say, page?, log?, taken, stopped }`. A page is a live picture (`computers` / `browser` frames); the sample draws a made-up page | browser, terminal |
| `phone.workTake { id, on }` | take control of a tab or give it back; the agent waits while you hold it | browser, terminal |
| `phone.workStop`, `phone.workWake` | stop what an agent does in a tab; wake a sleeping one | browser |
| Pinch to zoom | not drawn; the real page is a picture stream the shell owns | host |

## The huddle band and the call screen

| Query or action | Shape needed | Owner |
|---|---|---|
| `phone.huddle { id }` | the huddle of a room: who is in it, the lines said so far (speaker, words, the change each made), muted, ended, the changes with undone flags, the agenda. Live, speech arrives as it is said (a stream); the sample steps one line every 2.5 s on the shared clock | talk |
| `phone.huddleMute`, `phone.huddleLeave`, `phone.huddleUndo` | mute yourself; leave, which writes the summary; undo or redo one change the huddle made | talk |
| `phone.ring { id }` | a scheduled huddle ringing: the project, who is in it, the agenda, one line. Answer starts the huddle in the room, Decline goes back | talk, calendar |
| `phone.huddleStep` | sample only: it stands in for speech arriving | none |


## Live maps (what is wired, what waits on a merge)

Wired, each taking the desktop's own map for the same data and only reshaping the answer (`live.ts`, tested in `live.test.ts`): `phone.home` (the shell's `shell.projects`, goals as cards), `phone.asks`, `phone.approve`, `phone.reject` (the shell's `tasks.needs_you` and `tasks.decide`; the two choices read Allow and Deny), `phone.threads`, `phone.thread`, `phone.newThread`, `phone.say` in a thread (the room's maps), `run.board` (the run surface's map).

Not wired, because the desktop map is not on `v2` yet; on a live Space these read nothing until it lands, then it is an import of that surface's `maps`: mail and texts (s9-mail), Skills & Connectors (s5-learn), Settings (s7-settings), the huddle (s9-mail), Find (s4-library has `library.index`, not a search), Account, Lock, Away and the catch-up (s0-host `shell.away`, `shell.catchup`).

Not wireable as a map: the browser and terminals. The work surface reads a socket client (`workClient`, frames and terminal output), not a capability answer, so the phone should mount that surface's own view for a tab rather than reshape it.

The question on a card and the count of them come from `phone.asks` (`withAsks` in home.ts). Home's gaps on a live Space: the money on a card, the count of messages and the Space's name have no single capability behind a goal card yet (shell GAPS.md). The phone draws a card without them; it does not invent them. A thread's project name and the time of a message are not in the room's map (project id and an empty time stand in).

## A project's Overview, Plan and Decisions; Usage; the pages in front of the app

| Query or action | Shape needed | Owner |
|---|---|---|
| `phone.project { id }` | the goal's own pages as one answer: Overview lines (progress read from the calendar and Instantly, running, waiting with reasons, needs you), one money total that opens by tool, the automated share; the plan's pieces `{ id, title, agent, by, state, status, stand, doneWhen[], owner? }`; the board of questions, decisions and facts. s3-goal owns these on the desktop; when its maps land on `v2` this becomes an import of them | goals |
| `phone.assign { id, to }` | assign a piece to the person or back to the agent | goals |
| `phone.boardAdd { id, kind, text }` | add a question, a decision or a fact | goals |
| `phone.usage` | minutes of supervision and deep work per project and over time (the one place minutes are shown), the week's money total, "give time back" suggestions with Do it and Undo | usage, goals |
| `phone.give { id }` | do or undo one way of giving time back | usage |
| `phone.door { id }`, `phone.doorAct` | the signed-out, link sent, expired link, used invite, Space not answering and invitation pages: title, one sentence, buttons that go to another page or tell the shell what was chosen. The desktop's `start` surface shows the same pages; the phone should read its answer | start, identity |

## Live maps, second pass (goal, mail, huddle on `v2`; the work surface mounted)

Now wired by importing the desktop maps and reshaping: a project's head, plan and decisions (`goal.snap`, `goal.pieces`, `goal.board`; assign and add through `goal.assign` and `goal.board.add`), mail and texts (`mail.overview`, `texts.overview`; Send through `mail.send` or `text.send` with a key; Leave it through `mail.discard`), the huddle (`huddle.call`, which today answers only what `talk.status` knows: the call's owner, no lines).

Still without a desktop map, so a live Space reads nothing: Undo of a send and of Leave it (the mail surface has no `mail.undo` map), Mute, Leave and the agenda of a huddle, the call screen (`phone.ring`), Skills & Connectors (s5-learn), Settings (s7-settings), Find, Account, Lock, Away, the catch-up, Usage and the sign-in pages (no `start` surface on `v2` yet).

The project's browser and terminals are no longer drawn by the phone at all: `view: 'work'` mounts the work surface through the shell's `mountSurface` (`phone/GAPS.md` earlier sections about `phone.work` are void).

## Spent

`phone.spent { id }` reads `engine.spend.by_project` directly (micros to dollars, zero rows dropped, nothing at zero). A thread shows by its id until the room's thread list can name it, and the project's name is its id (room/goal maps carry them elsewhere). Usage's all-projects money line has no all-projects capability: the phone shows it per project (Overview, Spent) for now.
