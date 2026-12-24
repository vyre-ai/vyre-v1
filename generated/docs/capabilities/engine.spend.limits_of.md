# engine.spend.limits_of

Which limits a step of an answer counts against besides its project and the Space's month: the day and month of the person, the agent and its makers, and the Space's day, only those that are set (the budget door's call)

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/engine/spend/limits_of |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  asker?: string;
  agentId?: string;
};
```

## Output

```ts
type Out = {
  scopes: Array<string>;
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
    "asker": "example"
  },
  "output": {
    "scopes": [
      "example"
    ]
  }
}
```
