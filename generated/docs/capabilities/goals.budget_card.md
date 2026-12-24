# goals.budget_card

System: the budget door refused a step of this goal's project; put one Needs-you card in front of the goal's owner. Pressing Done on it raises this goal's budget to the amount on the card. Only the server may ask

| | |
|---|---|
| Module | goals |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/goals/budget_card |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  goalId: string;
  limitMicros: number;
  usedMicros: number;
  stepMicros?: number;
  shortMicros?: number;
};
```

## Output

```ts
type Out = {
  taskId: string;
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
    "goalId": "gol_a1b2c3",
    "limitMicros": 1,
    "shortMicros": 1,
    "stepMicros": 1,
    "usedMicros": 1
  },
  "output": {
    "taskId": "tsk_a1b2c3"
  }
}
```
