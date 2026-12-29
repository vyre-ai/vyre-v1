# block.withdrawn

A question was taken back by the agent that asked it, or put away by a person; its task is closed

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
  blockId: string;
  agentId?: string;
  note?: string;
};
```
