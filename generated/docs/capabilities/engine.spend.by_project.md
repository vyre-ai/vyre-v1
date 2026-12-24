# engine.spend.by_project

One project's real money for a period (this calendar month when no dates are given), by tool, by day and by chat (chats the asker cannot read are one other total): what keys and paid tools cost, never a plan

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | project (/projectId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/engine/spend/by_project |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  projectId: string;
  from?: number;
  to?: number;
};
```

## Output

```ts
type Out = {
  projectId: string;
  name: string;
  totalMicros: number;
  byTool: Array<{
      tool: string;
      micros: number;
    }>;
  byDay: Array<{
      day: string;
      micros: number;
    }>;
  byThread: Array<{
      threadId: string;
      title: string;
      micros: number;
    }>;
  otherMicros: number;
  unknownCount: Array<{
      tool: string;
      count: number;
    }>;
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
    "from": 1760000000000,
    "projectId": "prj_a1b2c3",
    "to": 1760000000000
  },
  "output": {
    "byDay": [
      {
        "day": "example",
        "micros": 1
      }
    ],
    "byThread": [
      {
        "micros": 1,
        "threadId": "example",
        "title": "example"
      }
    ],
    "byTool": [
      {
        "micros": 1,
        "tool": "example"
      }
    ],
    "name": "example",
    "otherMicros": 1,
    "projectId": "prj_a1b2c3",
    "totalMicros": 1,
    "unknownCount": [
      {
        "count": 1,
        "tool": "example"
      }
    ]
  }
}
```
