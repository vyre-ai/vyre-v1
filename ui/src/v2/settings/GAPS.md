# Settings: what the product cannot answer yet

Lane s7-settings, 17 Dec 2026. `live.ts` answers what exists; the rest keeps the sample's answer. Each line: the query or action, the shape needed, which module should own it.

## Answered today (live.ts)

| Query or action | Capability |
|---|---|
| AI accounts (settings, system view, usage) | `providers.list` |
| People and roles | `access.principals.list`, `access.roles.list` |
| Add an AI key | `providers.add` (the key goes to this one capability and nowhere else) |
| Sign in to an AI subscription | the app's `startFlow` / `checkFlow` (`apps/app/src/ai-signin/flow.ts`), injected |
| Remove an AI account | `providers.remove` |
| End Away | `notifications.away.clear` |

## Not answered yet

1. **Away, open ended (rule L58).** `notifications.away.set` needs `until` and a `delegate`. The rule says Away has no end time, comes on after 15 minutes idle or on a schedule, and the host is its one source. Needed: `notifications.away.set { on: boolean; since?: ts }` plus `notifications.away.get { away; since; schedule: 'none'|'nights'|'nights and weekends'; idleMinutes: 5|15|30|null }`, and `notifications.urgent` deciding by code the five cases (waiting costs something, broken and spending, security, a person mentions or calls, the person's own rules, listed as `{ text }[]`). Owner: `notifications`. Until then the host passes `away=HH:MM` in `start` and hears `onAction({type:'away'})`.
2. **Usage by week, project and tool (rule L59).** `providers.list` gives a per-provider cost since `periodStart` only. Needed: `usage.week { weekOf?: ts } -> { label; total; budget|null; byProject: {id,name,usd,estimated?}[]; byTool: {id,name,usd,estimated?}[]; subscriptions: {id,name,note}[]; time: { total: minutes; byProject: {id,name,minutes}[] } }`, added up from the ledger; paid tools (email sending, scraping, texts, calls, data providers) declare a price per unit. Owner: `logs` or a new `usage` read over the ledger. Shown today: paid keys only, no projects, no time.
3. **Your time.** Minutes measured per project, in one place. Owner: `runs` / `tasks`.
4. **Computers (servers) page.** A real company now sees its computers, adds one, allows or refuses it and removes it (computers.ts). Still missing from the prototype: The prototype's servers are machines that run Vyre: add (own, cloud, rented), approve a joiner, make main, remove, load, spec, what runs on each. `computers.*` is agent computers; `network.server_*` and `machines` hold part. Needed: `machines.list { }-> { id; name; kind; main: bool; awake: bool; use: number; spec: string; runs: string[] }[]`, `machines.add`, `machines.approve`, `machines.make_main`, `machines.remove`, and a join line request (the one-time token stays on the server; the screen shows it masked and copies it through `settings.copy-secret`). Owner: `machines`.
5. **Storage and backups.** A real company now sees and changes where backups go and runs, checks, restores and deletes them, turns encryption on or off (backups.ts) and exports everything as a zip (export.ts). Not carried over from the older pages: exporting records only as CSV or Excel, and a custom backup schedule (only a daily time). Still missing: Place of files, backups, packed history, free space and years left, buckets (name plus a Vault key handle), drives, network folders, export of a person's data. `backup.config_get/set` and `mounts.*` exist; the "years of room" figure, bucket test write and export do not. Owner: `backup`, `mounts`.
6. **Services (integrations).** One list of the eight jobs with the provider chosen, who may use it, last used, expiry of its key, renew. `connections.list` has the connections; there is no "job" grouping, no expiry or renew. Owner: `connectors`.
7. **GitHub.** Repos and pull requests. Owner: `github`. Outside AI tools are real (outside.ts, mcp.connected.*). There are no made API keys: a tool signs in, so the old `keys` page (a list of sign-in sessions, where closing one does not end access) has no home here.
8. **Members.** Inviting by email or link, taking an invite back, changing a role and removing work (people.ts). Missing: making a team, choosing what a new person starts with (projects, agents, channels), suspending, and Principals carry no email. A relay invite link (`/join#...`, a company with no public address) still opens the old screens. Owner: `members`.
9. **Menu choices** (language, time zone, 24 hour, start place, notification hours, second step, lock time, memory rules, model choices per kind of work, what each AI may see): the `settings.*` registry exists (`settings.get/list/page`) but the keys are not defined for these. Each `set` is told to the door as `settings.set { id, value }` and not stored.
10. **Approvals (check-in dial, asks, always allowed).** `permissions` has no manifest. Owner: `permissions` / `gate`.
11. **Audit.** `audit.list` answers the lines; the count "1,284 actions this week" needs a count by period.
12. **AI account details.** Models per account and weekly meters ("41% this week, resets Monday") are not on `providers.list`. Needed: `providers.list` rows with `models: string[]` and `meter: { label; pct; resetsAt }[]`.
13. **Sign-in sheet.** The three timed lines are still the prototype's clock. The door's `settings.ai-sign-in` and `sys.sign-in` return `{ flowId, instruction, url?, userCode?, needsCode }`; the sheet should show those and poll `check`.
14. **Live updates.** `watch` reads once. The engine's feed should push changes (a server joining, a setup line done).
15. **Tokens that the shared sheet lacks.** `--ink4` and `--field` are not in `ui/src/v2/tokens.css`; `settings.css` defines them from `--ink3`, `--ink` and `--main` with `color-mix`. Owner: s0-host.
16. **Long tasks per project.** `engine.checkpoint.get` answers for a chat (its project, else the Space), not for a project by id; a project row reads "as the Space does" until it takes `{ scope, scopeId }`. Owner: `engine`.
17. **Usage.** `engine.usage.query { by: day|person|agent|model|account }` exists with totals; Usage reads `providers.list` today. Mapping the week by model and account is the next slice; by project and tool needs the ledger roll-up in item 2.
18. **Live maps replace the injected flows.** The AI sign-in is `providers.subscription_start` and `providers.subscription_complete` (check treats `validation.precondition_failed` as waiting); a key is `providers.add` (once, input never kept). Sign-in of the app stays the app's: Start hands over with `onOpen({ kind: 'sign-in', id })`.
19. **Copying a made key, the join line, the invite link, the MCP address and the Space key.** Each goes through `settings.copy-secret { what, id }` or `sys.copy-secret { what }`, which no capability answers yet; the screen never holds the value. Owner: the shell (the host copies what it holds), and `access` (made keys shown once).
20. **Page parts with no capability: computers, storage, services, approvals, audit count, profile details.** With nothing answered they show their words and "nothing yet", never a sample. A person's name is `session.me`.
21. **Setup grant of outside agents.** Done in outside.ts and live.ts (`settings.tools`, `settings.setup-set`).
22. **License.** Settings, General part, shows `license.status` (state, customer, seats, expiry, notice, spaceKey, sends, lastTry) and takes a code through `license.activate { code }` from a hidden field. All three are mapped in live.ts. `license.install { file }` is reached through `ctx.pickFile` (accept .lic,.txt) from the press. Only who may change the workspace gets the code field.

## Old Settings pages moved here: what did not come
- Phone access: no QR code to scan, only the steps in words.
- Past coding sessions cannot be imported in bulk from Settings.
- The company picture is still uploaded on the old page.
- Appearance has no colour themes, own-theme maker, theme links, keyboard shortcut list or language choice. Asked Ivan (#f5breqse).
