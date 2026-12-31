# task.snoozed

A request was snoozed until a time, or set aside

| | |
|---|---|
| Module | tasks |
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
  taskId: string;
  until: number | null;
  aside?: boolean;
  blockId?: string;
};
```
