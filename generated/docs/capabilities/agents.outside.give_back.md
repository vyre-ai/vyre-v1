# agents.outside.give_back

System: an outside agent left before the job it took reached it; it waits again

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
| HTTP | POST /v1/agents/outside/give_back |
| MCP tool | none |
| CLI | none |
| Emits | agent.job_queued |

## Input

```ts
type In = {
  agentId: string;
  jobId: string;
};
```

## Output

```ts
type Out = {
  queued: boolean;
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
    "jobId": "example"
  },
  "output": {
    "queued": true
  }
}
```
