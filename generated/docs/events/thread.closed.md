# thread.closed

A thread was marked done, by a person or by an agent whose work is done

| | |
|---|---|
| Module | chat |
| Schema version | 1 |
| Subject | thread at /threadId |
| Visibility | participants |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | default |

## Payload

```ts
type Payload = {
  threadId: string;
  by?: string;
  how?: "person" | "work_done";
  foldedInto?: string;
};
```
