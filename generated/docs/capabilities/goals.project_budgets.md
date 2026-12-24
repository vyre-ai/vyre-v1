# goals.project_budgets

System: the budgets of a project's open goals as numbers only (goal id, budget in micro-dollars, when it began), whoever may open them, for the budget door. No title, no words. Only the server may ask

| | |
|---|---|
| Module | goals |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | member |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/goals/project_budgets |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  projectId: string;
};
```

## Output

```ts
type Out = {
  goals: Array<{
      goalId: string;
      budgetMicros: number;
      startedAt: number;
    }>;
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
    "projectId": "prj_a1b2c3"
  },
  "output": {
    "goals": [
      {
        "budgetMicros": 1,
        "goalId": "gol_a1b2c3",
        "startedAt": 1760000000000
      }
    ]
  }
}
```
