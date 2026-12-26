# engine.hello

Ask an agent I just made to say hello in our main chat: once, and that turn can only talk

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | low |
| Resource | agent (/agentId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/engine/hello |
| MCP tool | none |
| CLI | none |
| Emits | turn.queued |

## Input

```ts
type In = {
  agentId: string;
};
```

## Output

```ts
type Out = {
  threadId: string;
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
    "agentId": "agt_a1b2c3"
  },
  "output": {
    "threadId": "thr_a1b2c3"
  }
}
```
