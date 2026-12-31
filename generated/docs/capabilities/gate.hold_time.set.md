# gate.hold_time.set

Set how long you hold the ask for one action; with no seconds it goes back to 5, or 7 for money and what cannot be taken back. Never under 3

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
| MCP tool | none |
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
