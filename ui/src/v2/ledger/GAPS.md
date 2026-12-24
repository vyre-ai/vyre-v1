

`live.ts` answers the day's tasks and the steps inside one from `runs.activity.list` and `runs.steps`. Everything else below answers empty, or says "is not available yet" and changes nothing. Inputs of an act are a sentence, never a value.

## Mapped today

| Surface need | Capability |
|---|---|
| The day's tasks (title, who, when, outcome as one of worked, failed, undone) | `runs.activity.list` (scope `mine`) |
| The calls inside one task | `runs.steps` (the durable step log) |

## Gaps

| Query or action | Shape needed | Owner |
|---|---|---|
| Calls with words a person reads ("Added the other 60 leads: None were already in") and an app name | `label`, `result` and `app` on a step row; today the step key and its state are shown | runs |
| Per-task call counts (worked, failed, undone) and the goal of a task | `tally: { worked, failed, undone }` and `goal: { id, name }` on an activity row | runs, goals |
| An act opening to seven fields (Intent, Inputs, Authorization, Results, Verification, Cost, Lessons) | `runs.act.get { runId, step }` returning `{ intent, inputs, authorization, results, verification: { kind, text }, cost, applied, gaveRise, seen }`; verification kind is checked, confirmed, contradicted or unverified | runs, audit |
| Reads rolled up into one quiet line | `reads: { line, app, time, items[] }` grouped by the step log | runs |
| "Checked 3 past runs first" | `past: { at, lessons[] }` on a run, from the lessons the engine loaded | engine, memory |
| "What came back later" | `later: [day, text][]` and `last`, written by the verifier when a result is seen again | engine |
| The day's time and day labels in the person's own zone | the host passes the person's zone; `live.ts` shows UTC and calls the newest row's day today | host |
| Agent renamed ("Mira, now Ava") | `was` on the agent, and the time of the rename | agents |
| Changes to skills and connectors ("Sage added a line to Bounce cleanup"), each with state held, testing or retired and a link to that item's versions | `changes: { id, item, itemName, who, text, when, state }[]` on the page, from the versions of skills and connectors (`skills.history`, connection changes) | agents |
| `ledger.change`: Retire, Restore | `skills.undo` and `skills.mine.set` reach a skill; one change-level restore needs `skills.restore { skillId, rev }` | agents |
| Quick find ("How add leads went before", with what the agent takes from it) | `ledger.find { q }` over audited acts grouped by kind of call, with `take` lessons; `audit.list` has no kind of call | audit, memory |
| How we know (sampled answers, reported answers, restore checks) | `checks: { id, line, rows[] }` written by the checks that run on their own | engine, backup |
| Live refresh (`watch`) | a subscription on `run.updated` | host |

## Live maps (`export const maps`)

Reads: `ledger.page` (runs.activity.list) and `ledger.task` (runs.steps; the title, who and when come from the page row passed in). Not mapped: `ledger.find` (answers null) and the action `ledger.change` (refused).
