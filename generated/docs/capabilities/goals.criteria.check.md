# goals.criteria.check

Say a criterion of a piece of work is met (or reopen it), and how it was checked. Not by the one doing the piece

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
| HTTP | POST /v1/goals/criteria/check |
| MCP tool | goals_criteria_check (tasks, deferred) |
| CLI | none |
| Emits | goal.updated |

## Input

```ts
type In = {
  goalId: string;
  taskId: string;
  index: number;
  met: boolean;
  how?: string;
  evidence?: string;
};
```

## Output

```ts
type Out = {
  criteria: Array<{
      text: string;
      how: string;
      met: boolean;
      metAt?: number;
      metBy?: {
        kind: "person" | "agent" | "group" | "role";
        id: string;
      };
      evidence?: string;
    }>;
  setBy?: {
    kind: "person" | "agent" | "group" | "role";
    id: string;
  };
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
    "evidence": "example",
    "goalId": "gol_a1b2c3",
    "how": "example",
    "index": 1,
    "met": true,
    "taskId": "tsk_a1b2c3"
  },
  "output": {
    "criteria": [
      {
        "evidence": "example",
        "how": "A test on every row",
        "met": true,
        "metAt": 1760000000000,
        "metBy": {
          "id": "agt_a1b2c3",
          "kind": "person"
        },
        "text": "Each email verified by Findymail"
      }
    ],
    "setBy": {
      "id": "agt_a1b2c3",
      "kind": "person"
    }
  }
}
```
