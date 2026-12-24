# agents.outside.seen

System: an outside agent called a tool, or waits for a job: its status follows

| | |
|---|---|
| Module | agents |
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
| HTTP | POST /v1/agents/outside/seen |
| MCP tool | none |
| CLI | none |
| Emits | agent.seen |

## Input

```ts
type In = {
  agentId: string;
  waiting?: boolean;
};
```

## Output

```ts
type Out = {
  ok: boolean;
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
    "agentId": "agt_a1b2c3",
    "waiting": true
  },
  "output": {
    "ok": true
  }
}
```
