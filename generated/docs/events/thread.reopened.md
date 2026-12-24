# thread.reopened

A thread was reopened: a person reopened it, someone wrote in it, or its work was woken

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
  by?: "person" | "write" | "wake";
};
```
