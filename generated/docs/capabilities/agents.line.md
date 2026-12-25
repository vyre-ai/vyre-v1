# agents.line

An agent and its makers with each money limit, for adding up what helpers spend

| | |
|---|---|
| Module | agents |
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
| HTTP | POST /v1/agents/line |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  agentId: string;
};
```

## Output

```ts
type Out = {
  line: Array<{
      id: string;
      name: string;
      ownerId: string;
      dayCostMicros?: number;
      monthCostMicros?: number;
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
    "agentId": "example"
  },
  "output": {
    "line": [
      {
        "dayCostMicros": 1,
        "id": "example",
        "monthCostMicros": 1,
        "name": "example",
        "ownerId": "example"
      }
    ]
  }
}
```
