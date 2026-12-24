# watchdog.rule_removed

Someone took a rule away from the Watchdog

| | |
|---|---|
| Module | watchdog |
| Schema version | 1 |
| Subject | entity at /ruleId |
| Visibility | space |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | default |

## Payload

```ts
type Payload = {
  ruleId: string;
  projectId?: string;
};
```
