

`live.ts` answers the newest 200 tasks and the steps inside one from `runs.activity.list`, `runs.tree.get` and `runs.events.list`. Everything else below answers empty, or says "is not available yet" and changes nothing. The server keeps how a task ended, not whether one step worked, so no step gets a verdict and no calls are counted.

## Mapped today

| Surface need | Capability |
|---|---|
| The tasks (title, who, when, how it stands) | `runs.activity.list` (scope `mine`, `finished`), titles of chats from `threads.list` |
| The steps inside one task, helpers apart | `runs.tree.get` and `runs.events.list` (type `step`) |

## Gaps

| Query or action | Shape needed | Owner |
|---|---|---|
| What came back from a step, whether it worked, and its app | `result`, `ok` and `app` on a `step` event; today only its words and time are kept | runs |
| Per-task call counts (worked, failed, undone) and the goal of a task | `tally: { worked, failed, undone }` and `goal: { id, name }` on an activity row | runs, goals |
| An act opening to seven fields (Intent, Inputs, Authorization, Results, Verification, Cost, Lessons) | `runs.act.get { runId, step }` returning `{ intent, inputs, authorization, results, verification: { kind, text }, cost, applied, gaveRise, seen }`; verification kind is checked, confirmed, contradicted or unverified | runs, audit |
| Reads rolled up into one quiet line | `reads: { line, app, time, items[] }` grouped by the step log | runs |
| "Checked 3 past runs first" | `past: { at, lessons[] }` on a run, from the lessons the engine loaded | engine, memory |
| "What came back later" | `later: [day, text][]` and `last`, written by the verifier when a result is seen again | engine |
| Work older than the newest 200 tasks | a cursor on `runs.activity.list`; today the page says how many it shows | runs |
| Agent renamed ("Mira, now Ava") | `was` on the agent, and the time of the rename | agents |
| Changes to skills and connectors ("Sage added a line to Bounce cleanup"), each with state held, testing or retired and a link to that item's versions | `changes: { id, item, itemName, who, text, when, state }[]` on the page, from the versions of skills and connectors (`skills.history`, connection changes) | agents |
| `ledger.change`: Retire, Restore | `skills.undo` and `skills.mine.set` reach a skill; one change-level restore needs `skills.restore { skillId, rev }` | agents |
| Quick find ("How add leads went before", with what the agent takes from it) | `ledger.find { q }` over audited acts grouped by kind of call, with `take` lessons; `audit.list` has no kind of call | audit, memory |
| How we know (sampled answers, reported answers, restore checks) | `checks: { id, line, rows[] }` written by the checks that run on their own | engine, backup |

## Live maps (`export const maps`)

Reads: `ledger.page` (runs.activity.list, threads.list) and `ledger.task` (runs.tree.get, runs.events.list, threads.list). Not mapped: `ledger.find` (answers null) and the action `ledger.change` (refused).
