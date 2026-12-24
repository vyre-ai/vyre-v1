# engine.spend.ask_raise

Ask once for a limit that is used up (the budget door's call)

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | none |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/engine/spend/ask_raise |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  scope: string;
  limit: number;
  used: number;
  threadId?: string;
  agentId?: string;
  asker?: string;
};
```

## Output

```ts
type Out = {
  taskId?: string;
  line?: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "agentId": "example",
    "asker": "example",
    "limit": 1,
    "scope": "example",
    "threadId": "thr_a1b2c3",
    "used": 1
  },
  "output": {
    "line": "example",
    "taskId": "example"
  }
}
```
