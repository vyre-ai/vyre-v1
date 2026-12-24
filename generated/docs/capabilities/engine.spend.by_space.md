# engine.spend.by_space

All the real money the asker may see for a period (this calendar month when no dates are given): one line per project they can see, what no project holds, and tools whose cost was not reported (zero rows are dropped)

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
| HTTP | POST /v1/engine/spend/by_space |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  from?: number;
  to?: number;
};
```

## Output

```ts
type Out = {
  totalMicros: number;
  byProject: Array<{
      projectId: string;
      name: string;
      micros: number;
    }>;
  noProjectMicros: number;
  unknownCount: Array<{
      tool: string;
      count: number;
    }>;
  whole: boolean;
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
    "from": 1760000000000,
    "to": 1760000000000
  },
  "output": {
    "byProject": [
      {
        "micros": 1,
        "name": "example",
        "projectId": "prj_a1b2c3"
      }
    ],
    "noProjectMicros": 1,
    "totalMicros": 1,
    "unknownCount": [
      {
        "count": 1,
        "tool": "example"
      }
    ],
    "whole": true
  }
}
```
