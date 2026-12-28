# engine.move_to_background

Let the commands an agent waits for go on in the background, so it goes on with the rest. With a waiting message (Send now) the agent reads that at once; when nothing can be moved it is cut off and answers the message next

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | low |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/engine/move_to_background |
| MCP tool | none |
| CLI | none |
| Emits | turn.cancelled, turn.queued |

## Input

```ts
type In = {
  threadId: string;
  agentId?: string;
  messageId?: string;
};
```

## Output

```ts
type Out = {
  how: "moved" | "cut_in" | "nothing";
  moved: number;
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
    "agentId": "agt_a1b2c3",
    "messageId": "msg_a1b2c3",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "how": "moved",
    "moved": 1
  }
}
```
