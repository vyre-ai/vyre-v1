# chat.reviewer.check

Start the chat's built-in reviewer on a plan or a send that waits for a yes; Vyre calls this itself after a person switched it on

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
| HTTP | POST /v1/chat/reviewer/check |
| MCP tool | none |
| CLI | none |
| Emits | helper.started, thread.started, message.received, thread.unarchived |

## Input

```ts
type In = {
  threadId: string;
};
```

## Output

```ts
type Out = {
  started: boolean;
  helperThreadId?: string;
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
    "helperThreadId": "thr_a1b2c3",
    "started": true
  }
}
```
