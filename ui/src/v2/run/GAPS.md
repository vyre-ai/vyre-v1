# Automations surface: what the product cannot answer yet

Mapped live (`live.ts`): the board from `automations.list` (names, groups, triggers, last run status, paused), Pause and Resume (`automations.set_enabled`), Run now (`automations.run`). Every other name is answered from `sample.ts` and shows in the harness's gap report.

| Query or action | Shape needed | Owner |
|---|---|---|
| Runs and the last 24 hours as ticks, run history, "last result" sentence | `runs.list` by automation, folded into `run.board` rows: `ticks`, `hist` (the board needs one answer, the live map joins one capability) | runs, automations |
| Group names | `automations.groups.list` joined to the board; the map shows the group id | automations |
| Steps as sentences, each "Exact" or an agent's name | nodes of `automations.get` with a sentence each: `steps: { t: string; ex: 0 \| 1; agent?: string }[]`, `t` carrying pressable words `{current\|other}` | automations |
| Who runs it (the agent on a row) | `agent?: string` on `automations.list` rows | automations |
| Money per automation, one total that opens by tool (L59) | `spend?: { total: number; by: { tool: string; amount: number }[] }` for the month, absent at zero, with `estimated: boolean` | runs (cost ledger) |
| "Paced" (background work moved to a shared key) | `paced?: { sharePct: number; planPct: number }` on the board | engine |
| "Slept" (runs missed while the Mac slept) | `slept?: { from: number; to: number; ran: { id: string; at: number }[] }`; `scheduler.missed` has the rows but no window | scheduler-api |
| A wait's cause as a typed value | `waitCause: 'mac_asleep' \| 'scheduled' \| 'budget' \| 'approval' \| 'limit' \| 'key'` with `until?: number` and the one word that moves it, on `runs.list` rows and `scheduler.waits.list` | runs, scheduler-api |
| Standing trouble ("3 stopped for one reason") | `board.cause?: { reason: string; fixedBy: string; fixedAt: number; ids: string[] }` | engine |
| Retry a run | `run.retry { id }` is by automation; `runs.retry` needs the failed run's id, so the board must carry it | runs |
| Raise budget, Stop on a waiting item | `runs.budget.set` exists; Stop needs `automations.stop` on a wait, and a budget total per automation | runs |
| Add from a sentence (the reading) | `automations.draft.propose` returns a draft; need `understood: { watches, when, tells, runsIt }` and a Start | automations |
| Change by asking | `run.ask { id, text }` routed to the assistant (`automations.proposal.*`) | automations |
| Save sentence, steps, sharing, "if this Mac was asleep" | `automations.update` takes a definition, not sentences; need `if_missed: 'run_once' \| 'skip' \| 'run_each'` as a sentence | automations, scheduler-api |
| Make a step exact | `run.exact { id, step }`: an agent step with 20 identical runs becomes a fixed node | engine |
| Send a test to an outgoing address | `run.sendTest { id }` returns the status and time | automations |
| Switch to another AI account when one is full | `run.switch { id, to }` | accounts |
| Agents with session age, context and subagents | `agents.sessions` list with `since`, `ctxPct`, `subs: { task, model, age, ctxPct }[]` | agents |
| Group "num" line (progress of the goal) | `goals` progress string per group | goals |
| Templates for "Start from a ready automation" | `automations.templates.list` exists; map when the add reading lands | automations |
| Times in the Space zone | live rows carry timestamps; the surface needs `lib/zones.ts` through the app client | host |

On an automation page, still done on the old page: a person or group as who does an AI step, the reviewer and approver, which AI account it runs on; who may change it (versions and a new web address are on the new page). Values that are lists or come from another step are shown and not editable.
