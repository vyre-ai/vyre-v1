# engine.steps.keep

Keep your list of steps of what the person asked, whole each time. A step left open starts you again when your answer ends, a waiting one does not. An empty list takes it away

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | medium |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/engine/steps/keep |
| MCP tool | steps_keep (chats) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  steps: Array<{
      text: string;
      state: "open" | "done" | "waiting";
    }>;
};
```

## Output

```ts
type Out = {
  open: number;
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
    "steps": [
      {
        "state": "open",
        "text": "example"
      }
    ],
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "open": 1
  }
}
```
