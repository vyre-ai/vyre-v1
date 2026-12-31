# Skills and Connectors: what the product cannot answer yet

`live.ts` maps what 1.0 can answer. Each gap below answers from the sample, or says "is not available yet" and changes nothing. Owner is the module that should hold it.

## Mapped today

| Surface need | Capability |
|---|---|
| List of skills (Mine, shared with you, Space) | `skills.page` |
| Versions of a skill | `skills.history` |
| Undo the last version | `skills.undo` |
| Switch a skill on or off, pick its agents | `skills.mine.set` |
| Share with everyone or stop sharing | `skills.share` (`space`, `stop`) |
| Accept or decline a skill shared with you or brought from a link | `skills.shared.decide` |
| List of connectors (Mine, Space, agents, plugins) with health and last use | `plugins.connections.home` |
| Turn a connector off or on, share it with everyone | `plugins.connection.update` |
| Connect by an address | `plugins.connection.add_mine`, address from `plugins.registry.search` |
| Add a connector from the catalog, a pasted line or a settings file, with its keys kept in the Vault; for yourself or everyone here | `plugins.registry.search`, `vault.folders.list`, `vault.folders.create`, `vault.share`, `vault.item.put`, `plugins.connection.add_mine`, `plugins.connection.add` |
| Ask an admin to add one for the team | `vault.request` |
| Test, sign in and remove one connector | `engine.mcp.tools`, `engine.mcp.oauth_start`, `plugins.connection.forget` |
| Connected apps: list, connect, test, sign in again, disconnect | `connections.list`, `connectors.list`, `connections.create`, `connections.test`, `connections.reconnect`, `connections.delete` |
| Which websites an agent's browser may use | `browser.sites.list`, `browser.sites.set`, `browser.sites.remove` |
| The Space's rules for connectors | `plugins.connections.policy_set` |

## Gaps

| Query or action | Shape needed | Owner |
|---|---|---|
| Item state `trial` (Testing), counts `used`, `worked`, `failed`, `tries`, `last` | `{ state, used, worked, failed, tries, lastAt }` on a skill row and a connection row | agents (usage counted by the engine) |
| Item state `draft` written by an agent, `stale` (Outdated, `idle` days) | `state` plus `why` on the skill row; an agent as `author` with `authorKind` | agents |
| `learn.item` usage rows (`recent`) | `{ when, who, what, ok, ref }[]`, `ref` opens the ledger entry | audit (`audit.list` by subject) |
| Skill steps with what each step checks | `steps: { name, effect, check }[]` parsed from SKILL.md, on `skills.view` | agents |
| Connector tools with `reads / changes / sends / spends` and an On or Off switch for each | `mcp.tools.list` gives names; needs `effect` and a per-tool `on` with `mcp.tool.set` | mcp |
| `learn.tool` (switch one tool), new tool arriving Off | `{ connectionId, tool, on }` and a `new` flag on a tool | mcp |
| Learned apps (kind `app`: by API, MCP or its own Chrome, with how it was learned, routines) | an `apps` list: `{ appId, name, via, learnedBy, learnedAt, routines[] }` | agents (the learning loop; 2.0 only) |
| Version `before` and `after` (the difference) | `before`, `after` text on `skills.history` rows | agents |
| `learn.restore` of any older version | `skills.restore { skillId, rev }`; today only the last undo works | agents |
| `learn.suggestion` (an agent suggests a change to a skill) | `skills.suggestions.list`, `skills.suggestion.decide` | agents |
| `learn.say` (change an item by saying) | an agent turn that saves a new version through `skills.save` and returns the version id | engine |
| `learn.teach` (an agent writes a draft from how the person works) | `skills.draft { agentId, about }` returning a skill in testing | engine |
| `learn.send` (send to one person, keep in step or own copy) | `skills.share { to, mode: step or copy }` and a `peer` on the row | agents |
| `learn.reach` for `people` and `project` | `skills.share { to[] }` needs a people picker; a project scope on a skill row exists (`projectId`) but cannot be set here | agents |
| `learn.reach` first-share ask for agent-written skills | the Gate holds the share and the surface shows its card; today the surface asks once on its own | gate |
| Connector tools before connecting (`learn.probe`) | `plugins.registry.probe { url }` returning tools with effect, without connecting | mcp |
| Who wrote a connector (person name, not id) | `ownerName` on `plugins.connections.home` rows; today an id is shown | agents |
| Place name (`learn.place`) | the Space name; today a fixed word | settings |
| Live refresh (`watch`) | a subscription on `skill.mine_changed`, `plugin.connection_changed` | host |

## learn and new views (how an app was learned, an app being learned now)

| Query or action | Shape needed | Owner |
|---|---|---|
| `learn.record` for a learned app: steps, tools tried with calls and last use, the skill kept, how it mends itself, routines | `apps.record.get { appId }` returning `AppRecord` (see `queries.ts`) | agents (the learning loop; 2.0 only) |
| An app being learned now (`new` view): step 1 to 5, tools tried so far | `apps.learn.start { name }` and a `watch` on `apps.learn.progress`; the provider moves the step, the surface only draws it | agents, engine |
| Tools of an MCP connection with Read or Change, asks first, calls and last use | `mcp.tools.list` lists Vyre's own tools, not a connection's; needs `plugins.connection.tools { connectionId }` | mcp |
| How an MCP connection was connected, the skill kept, and who may use it | live shows only who used it and where its sign-in lives; steps, skill and fix card come with learned apps | agents |
| A browser-learned app's routines | `apps.routines.list { appId }` | browser |

## Live maps (`export const maps`), one capability for each name

Reads: `learn.skills` (skills.page), `learn.connectors` (plugins.connections.home), `learn.versions` (skills.history), `learn.record` (plugins.connections.home), `learn.probe` (plugins.registry.search). `learn.place` answers null (the page says "This Space").
Actions: `learn.skill.state`, `learn.skill.decide`, `learn.skill.reach`, `learn.skill.agent`, `learn.skill.restore` (the last version only), `learn.connector.state`, `learn.connector.reach`, `learn.connect`, and what the connector panels use (`connect-live.ts`).
Not mapped, so refused: `learn.tool`, `learn.suggestion`, `learn.say`, `learn.send`, `learn.teach`, `learn.connector.agent`, `learn.connector.restore`. Sharing a skill with some people or one project, and putting a skill on Testing, are refused with a sentence.
