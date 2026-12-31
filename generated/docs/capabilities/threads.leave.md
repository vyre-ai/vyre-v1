# threads.leave

Leave a chat with other people (a channel: channels.leave)

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | thread (/threadId) |
| Gate | delete when actor.kind == 'agent' |
| Idempotency | natural |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/threads/leave |
| MCP tool | threads_leave (chats, deferred) |
| CLI | none |
| Emits | channel.member_removed |

## Input

```ts
type In = {
  threadId: string;
};
```

## Output

```ts
type Out = {
  ok: boolean;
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
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "ok": true
  }
}
```
