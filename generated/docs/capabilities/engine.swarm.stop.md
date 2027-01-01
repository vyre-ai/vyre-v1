# engine.swarm.stop

Stop a swarm: its working helpers stop and no more start. Only the person who pressed Start, or an admin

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
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/engine/swarm/stop |
| MCP tool | none |
| CLI | none |
| Emits | turn.cancelled |

## Input

```ts
type In = {
  swarmId: string;
};
```

## Output

```ts
type Out = {
  stopped: boolean;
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
    "swarmId": "example"
  },
  "output": {
    "stopped": true
  }
}
```
