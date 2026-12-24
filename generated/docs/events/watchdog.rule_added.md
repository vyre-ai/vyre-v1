# watchdog.rule_added

Someone gave the Watchdog a rule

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
