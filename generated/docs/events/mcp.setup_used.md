# mcp.setup_used

An authority act ran under a setup grant: the agent, the person who gave the grant, and what it did

| | |
|---|---|
| Module | mcp |
| Schema version | 1 |
| Subject | agent at /agentId |
| Visibility | participants |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | setup.used |
| Retention | audit |

## Payload

```ts
type Payload = {
  agentId: string;
  giver: string;
  cap: string;
  did: string;
  at: number;
};
```
