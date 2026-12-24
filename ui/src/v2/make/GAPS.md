# What a project is made of: what the product cannot answer yet

Mapped live (`live.ts`): `make.made` from `projects.crew`: the Agents part (the team) and the Tasks part (what is under way). Every other name is answered from `sample.ts` and shows in the harness's gap report.

| Query or action | Shape needed | Owner |
|---|---|---|
| Goal part | `goals.get` joined into `make.made` (one map holds one capability): `goal: { title, line }` on the crew answer or a project overview | projects, goals |
| Automations part | `automations.list` by group, joined into `make.made` | automations |
| Tools of a project, with counts per connector | `tools: { connectorId, name, how: 'API' \| 'MCP' \| 'Browser', count }[]` per project | connectors |
| Skills used by the project's agents | `skills: { id, name, agent }[]` per project | agents |
| Records and files that belong to a project, with counts | `records.counts` and `files.list` take a project; need a `belongsTo` filter | records, files |
| Views (apps agents made) of a project | `apps: { id, name, screens: string[] }[]` | apps |
| Secrets a project may reach | `vault.usage` by project: `{ id, name, how }[]` | vault |
| Asks always held for a person | `asks: { id, text, state: 'held' }[]` per project | gate |
| The set-up as it happens | an event stream of `{ step, agent, state, text }` for a new project (`make.setup`, watched) | engine |
| `make.replay` | replay of a recorded set-up | engine |
| `make.change` | a said change routed to the project's lead agent | goals, agents |
| `make.kinds`: the words, with one example each from this Space | one example per kind from the Space's own data | projects |
