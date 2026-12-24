# automation.trouble

An automation that is on failed for the first time, or for the third time in a row: its keeper says it in a chat

| | |
|---|---|
| Module | automations |
| Schema version | 1 |
| Subject | automation at /automationId |
| Visibility | space |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | run_logs |

## Payload

```ts
type Payload = {
  automationId: string;
  name: string;
  ownerId: string;
  shared: boolean;
  code: string;
  runId?: string;
  message?: string;
  failures?: number;
  agentId?: string;
  madeIn?: string;
};
```
