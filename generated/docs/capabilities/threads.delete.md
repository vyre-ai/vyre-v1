# threads.delete

Delete a chat with only me and agents in it (threads.restore undoes it). One with other people is left instead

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
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/threads/delete |
| MCP tool | threads_delete (chats, deferred) |
| CLI | none |
| Emits | thread.deleted |

## Input

```ts
type In = {
  threadId: string;
};
```

## Output

```ts
type Out = {
  deleted: boolean;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "deleted": true
  }
}
```
