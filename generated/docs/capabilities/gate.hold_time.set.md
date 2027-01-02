# gate.hold_time.set

Set how many seconds a person holds the card for one action: 3 or more, no longest; no seconds goes back to the default

| | |
|---|---|
| Module | gate |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | authority (rules) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/gate/hold_time/set |
| MCP tool | gate_hold_time_set (meta) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  cap: string;
  seconds?: number;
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
    "cap": "example",
    "seconds": 1
  },
  "output": {
    "ok": true
  }
}
```
