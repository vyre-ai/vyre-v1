# automation.answered

A run of an automation that is on ended well and its last step was an AI: its answer goes into a chat. The words are not in here, they stay with the run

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
  runId: string;
  step: string;
  ownerId: string;
  shared: boolean;
  trigger: string;
  agentId?: string;
  madeIn?: string;
};
```
