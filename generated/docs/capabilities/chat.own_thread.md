# chat.own_thread

The engine only: before the agent's first real act for words typed on Home, open the job's own thread, or say that it stays in the main chat

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | medium |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/chat/own_thread |
| MCP tool | none |
| CLI | none |
| Emits | thread.started, message.received |

## Input

```ts
type In = {
  threadId: string;
  messageId: string;
  stay?: boolean;
};
```

## Output

```ts
type Out = {
  where: "thread" | "here" | "gone";
  jobThreadId?: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "messageId": "msg_a1b2c3",
    "stay": true,
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "jobThreadId": "thr_a1b2c3",
    "where": "thread"
  }
}
```
