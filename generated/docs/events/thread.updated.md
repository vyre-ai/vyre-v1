# thread.updated

A thread title, folder, listing or owner changed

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
  fields: Array<string>;
  starter?: string;
  reach?: "project" | "people";
  home?: string;
};
```
