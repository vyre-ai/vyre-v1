# Shell gaps: what the product cannot answer yet

`live.ts` answers the queries below from real capabilities. These it cannot, so it answers the least that is true (an empty list, the current Space only) and does not use the sample. Each line says the query, the shape needed, and which module should own it.

| Query or action | What is missing | Shape needed | Owner |
|---|---|---|---|
| `shell.projects` card facts | A goal has progress and a status, but not the card's trajectory, its team, its money, or "last moved". | `goals.list` rows carrying `readings: number[]` (the last 12 to 30 numbers of the finish measure), `pace` or `target`, `team: { kind, id }[]` (lead and helpers), `spent: number` and `budget?: number` in dollars (L59), `lastAt: number` | goals |
| `shell.projects` as projects | The wall draws goals today. A project (`projects.list`) has no outcome sentence or number. | Either every project has one lead goal, or `projects.list` returns the same card facts as a goal | projects, goals |
| `shell.asks` text and action | `tasks.needs_you` gives the task, not the button words ("Approve", "Send it") or what the answer costs. `shell.approve` calls `tasks.decide` with `verdict: approve`, which only fits a task awaiting approval; an ask that needs an answer goes through `chat.answer_block`. | `needs_you` items with `{ action, detail?, byAgent, waitedMs, urgent }` and one `tasks.answer_ask` that picks the right path | tasks |
| `shell.screens`, `shell.screens.save` | The wall's screens (names, order, which project sits where) are kept only in the browser. | `home.layout_get` and `home.layout_set` per person and Space | home |
| `shell.space.switch` | Not needed in the product: a Space that has an `address` is opened by the host (`onAction({ type: "open-space", id, address })`). The sample, which has no addresses, still switches inside the shell. | `spaces.mine` carrying `address` | spaces |
| `shell.count.running` | `runs.count` with `scope: mine` counts the person's Runs, not every automation running in the Space they can see. | `runs.count` with `scope: visible` | runs |
| `shell.count.messages` | `spaces.switcher` returns `unread` for the Space; "messages waiting" in the top line should be the mail and chat the person has to answer. | one `inbox.waiting_count` | inbox, chat |
| `shell.say` | Nothing takes a sentence typed in the one composer with no window to take it ("Ask anyone, or start anything"). | `chat.say_to_vyre { text }` returning `{ handled, threadId? }` | chat, engine |


| Account: people | The account menu's Team row opens Settings; the shell does not list people. `members.list` exists but the shell has no screen that uses it. | none for the shell; Settings owns the list | settings |

| The ask bar: reply and approval | The shell starts the chat, posts the sentence and opens it; the streamed reply and a held approval card are drawn by the room (engine.live_turns and its own card). The shell does not draw them. | none | room |
| The ask bar: a named agent | A sentence goes to the Assistant only; "@name" is not read. | match names from `agents.list` | shell |

## Not done in the shell itself

- Wall widgets (Next appointment, Mail, Time zones, Waiting for you, Facebook ads, Stripe, Chats) and the list and one-at-a-time views of the wall: not ported. The card wall is.
- The minimised overlay shows each window as an icon and a title, not as a picture of the window.
- Dragging a window by its head to reorder, drag of a card between screens, and "Say name this screen Money": not ported.
- The phone layout of the host (`b8zz3-phone.js`, `b5-phone.js`) is not ported.
- Seat views ("see it as Sam"), the Chrome host, and the first-run door: not ported.

## The first-run checklist (home)

`shell.checklist` is `home.checklist` (five items, each with a done mark; hidden once all are done or dismissed) and `shell.checklist.dismiss` is `home.dismiss_checklist`. The sentences and where each step opens (`CHECK_STEPS` in view.ts) are ours, keyed by the product's item keys. The product has no checklist step for connecting an AI account or inviting someone; those need new items in `home.checklist`. The targets for meet_assistant (a chat) and open_first_project (a new goal) are guesses at what the shell can open today and need the room and goal owners to confirm.
