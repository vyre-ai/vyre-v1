# chat.question.put_away

A person closes a question card with its cross. No message, no wake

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
| Offline | queue |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/chat/question/put_away |
| MCP tool | none |
| CLI | none |
| Emits | block.withdrawn |

## Input

```ts
type In = {
  threadId: string;
  blockId: string;
};
```

## Output

```ts
type Out = {
  putAway: boolean;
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
    "blockId": "blk_a1b2c3",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "putAway": true
  }
}
```
