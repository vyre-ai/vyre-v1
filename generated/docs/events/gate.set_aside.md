# gate.set_aside

The person set a held call's card aside; the call waits

| | |
|---|---|
| Module | gate |
| Schema version | 1 |
| Subject | task at /taskId |
| Visibility | participants |
| Label | subject |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | default |

## Payload

```ts
type Payload = {
  holdId: string;
  taskId: string;
  capName: string;
  agentId?: string;
  actingFor?: string;
};
```
