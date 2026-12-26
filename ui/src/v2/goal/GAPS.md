# Goal surface: what the product cannot answer yet

Lane `s3-goal`, 17 Dec 2026. The surface reads five queries and takes seven actions (`queries.ts`). `live.ts` maps what exists today onto `goals.get`, `tasks.assign`, `goals.update` and `goals.confirm`. Every field below is left empty in live (never the sample), so a real goal shows nothing invented.

Status: slice 2 (the goal lane, `modules/goals`) built plan criteria and the Decisions page; the rest below is open and owned by the module named.

## Reads

| # | Field of the answer | Shape needed | Owner | Today |
|---|---|---|---|---|
| 1 | `goal.pieces[].was` (the agent a person took a piece from, for "Assign to Mira") | `was: Who` on each task of `goals.get`, set by `tasks.assign` when a person takes a piece | tasks | open. **Done in slice 2:** `criteria` and `setBy` (goals.criteria.set and goals.criteria.check; the plan's `doneMeans` become criteria written by whoever planned) |
| 2 | `goal.board` | **Done in slice 2:** `goals.board.list` and `goals.board.add` (append only, evidence required of an agent's fact, `disagreesWith`, `answers`). Still open: a person's name for a line they wrote (members directory) | goals | read through `goals.board.list` |
| 3 | `goal.snap.funnel` | `{ label, n, tab }[]`: the named stages of the goal's number, each read from a source | goals | none: a goal counts one number (`finish.source`) |
| 4 | `goal.snap.objectives` beyond the first | `finish` becomes a list, or `goals.get` returns `objectives: { line, value, target, source, readAt }[]` | goals | one objective, built from `finish` and `progress` |
| 5 | `goal.snap.now` (each thread in one line) | per thread: `{ threadId, name, who, line, state, step?: [n, total], need? }`, line written by code from the thread's state | threads (engine) | derived from the plan's tasks: one line per open task with an agent |
| 6 | goal.snap.spend by tool, by day, by thread | **Done:** mapped to engine.spend.by_project (v2-engine-2, 2ec1f8f10) through the goal project; a thread is named Goal chat when it is the goal chat, else the start of its id (a thread name read is still wanted). A goal with no project, or a Space that cannot answer, keeps the goal own spend | engine | live, once v2-engine-2 is merged |
| 7 | `goal.notes` (an agent's notes for the goal) | `Record<agentId, { text, piece?, stale?, said? }[]>`: tried, expecting, next; `stale` set by code when the piece it is about finished | agents / memory | none |
| 8 | `goal.snap.learned`, `exact`, `automated`, `ladder` | `learned: string[]`, `exact: [rule, how it runs][]`, `automated: { now, before } (percent)`, `ladder: { rung, example, why }[]` | goals (retro), automations | none |
| 9 | `goal.snap.team[]` `what`, `lane`, `model`, `account` | one line each about the agent in this goal, the model and the account it runs on | agents | names only |
| 10 | `goal.snap.access`, `runs`, `runsLine`, `runsNote` | `access: { name, how, what, id }[]`, `runs: [account, when used][]` | connectors, accounts | none |
| 11 | `goal.snap.limits` and how often an agent checks in with people (every step, at milestones, only when stuck: drawn in the prototype) | `limits: string[]` (rules set by people, data) and the choice stored on the goal | goals | neither is kept by a goal, so neither is shown. `allowed` and `held` come from its `permissions` |
| 12 | `goal.snap.draft` before Go (`estimate`, `access` to learn, `rehearsal`) | an estimate of the money before Start: `{ total, parts, free }` | goals | `goals.get.draftPlan` has the steps only |
| 13 | `goal.snap.report` | the latest `goals.report` post as `{ by, when, text }` | goals | read from `activity` of kind `report`, when one exists |
| 14 | agent names | the surface asks `agents.list` once for the names of the lead and helpers; people show as "You" | agents, members | works: the live provider hands each answer its `call`; an agent whose name cannot be read shows as "An agent" |
| 15 | the deadline before an edit, in `goal.activity` | the old deadline on an `extended` or `edit` row | goals | only the first deadline is kept (the `started` row), so "It was 24 December" shows only when nothing in between changed it |

## Actions

| Action | Shape | Today |
|---|---|---|
| `goal.say` | `{ id, to: agentId, about: noteText }`: a message to the agent in the goal's chat, quoting the note | none (answered by the sample) |
| `goal.limit` | `{ id, index, text }`: a rule edited in place | none |
| `goal.board.add` | maps to `goals.board.add` | works |
| `goal.budget` | maps to `goals.update { budget: { spendMicros } }`, which replaces the whole budget object and drops `turns` | works; send the current `turns` along (needs the goal read first) |
| `goal.assign` | maps to `tasks.assign { slot: "assigned" }` | works; the person taking a piece does not record the agent it came from (see 1, `was`) |
| `goal.go` | maps to `goals.confirm` | works; the edited number and date of the plan sentence are not saved (`goals.update` first) |
