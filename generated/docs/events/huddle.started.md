# huddle.started

A huddle opened on a thread

| | |
|---|---|
| Module | huddles |
| Schema version | 1 |
| Subject | entity at /huddleId |
| Visibility | participants |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | transcripts |

## Payload

```ts
type Payload = {
  huddleId: string;
  threadId: string;
  by: string;
};
```
