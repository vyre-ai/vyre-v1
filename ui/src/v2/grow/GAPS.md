# How the agents are getting better: what the product cannot answer yet

Mapped live (`live.ts`): `grow.board` from `agents.list` (names and roles only). Every other part, and the Remove action, is answered from `sample.ts` and shows in the harness's gap report. A lesson is a line inside a skill or a connector, so there is no lessons part: the screen shows the agent's skills.

| Query or action | Shape needed | Owner |
|---|---|---|
| Two trend lines per agent: right the first time, asks per 100 calls | `trends: { firstTime: number[]; asks: number[] }` with seven weekly points each, from the run log | runs |
| What an agent knows (apps it learned, apps it built) with tool counts | `knows: { name, detail, kind: 'learn' \| 'app', id }[]` | connectors, apps |
| The agent's skills | `skills: { id, name, writtenBy }[]` from the skills an agent wrote or uses | agents |
| Set up without being asked | `setUp: { name, why, automationId }[]` for automations an agent made on its own | automations |
| What the person taught an agent, with Remove | `rules: { id, text, at }[]` and `grow.removeRule { agent, ruleId }` (agent instructions are appended by `agents.instruction.append`, with no list or remove) | agents |
| The one line each agent opens with | a sentence built from the trends | agents |
