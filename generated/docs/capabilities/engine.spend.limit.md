# engine.spend.limit

What the Space may spend in a month (its budget setting, or the Space monthly cap if that is more, plus what was raised this month), or none. An existing Space monthly cap therefore also limits the door (the budget door's call)

| | |
|---|---|
| Module | engine |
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
| HTTP | POST /v1/engine/spend/limit |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  scope: string;
  atMs: number;
};
```

## Output

```ts
type Out = {
  micros: number | null;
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
    "atMs": 1760000000000,
    "scope": "example"
  },
  "output": {
    "micros": 1
  }
}
```
