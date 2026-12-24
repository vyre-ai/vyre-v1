# computers.agent_tabs

The tabs an agent has open, only ones it opened itself: in its Space browser and in the asker's own Chrome, each with why it stays or when it closes. It never wakes a browser or computer. Who may watch the agent's browser may ask

| | |
|---|---|
| Module | computers |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | computers.watch |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/computers/agent_tabs |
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
  tabs: Array<{
      id: string;
      name: string;
      where: "shared" | "own";
      threadId?: string;
      lastUsedAt?: number;
      stays?: "watched" | "typed" | "in_front" | "busy" | "held";
      closesAt?: number;
    }>;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "agentId": "agt_a1b2c3"
  },
  "output": {
    "tabs": [
      {
        "closesAt": 1760000000000,
        "id": "example",
        "lastUsedAt": 1760000000000,
        "name": "example",
        "stays": "watched",
        "threadId": "thr_a1b2c3",
        "where": "shared"
      }
    ]
  }
}
```
