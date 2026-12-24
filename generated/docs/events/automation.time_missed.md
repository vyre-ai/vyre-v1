# automation.time_missed

A planned time of an automation that is on passed without a run, and its owner was not told yet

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
  reason: "late" | "busy" | "not_started" | "unreadable" | "license";
  why: string;
  agentId?: string;
  madeIn?: string;
};
```
