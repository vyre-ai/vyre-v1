# engine.spend.agent_gate

Before an answer: is a limit of the Space, the person, or the agent and its makers used up (the engine's call)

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
| HTTP | POST /v1/engine/spend/agent_gate |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  agentId: string;
  threadId?: string;
  asker: string;
  turnId?: string;
  free?: boolean;
};
```

## Output

```ts
type Out = {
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
    "free": true,
    "threadId": "thr_a1b2c3",
    "turnId": "example"
  },
  "output": {
    "line": "example"
  }
}
```
