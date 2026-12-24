# engine.spend.charge

Charge a hold that ran out at its ceiling, on its project or the Space (the budget door's call)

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
| HTTP | POST /v1/engine/spend/charge |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  projectId: string | null;
  micros: number;
  threadId?: string;
  personId?: string;
  agentId?: string;
  reason?: string;
};
```

## Output

```ts
type Out = {
  recorded: boolean;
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
    "micros": 1,
    "personId": "usr_a1b2c3",
    "projectId": "prj_a1b2c3",
    "reason": "example",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "recorded": true
  }
}
```
