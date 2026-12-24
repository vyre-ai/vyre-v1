# engine.spend.used

What a scope has really spent in the Space's month a time falls in, or since fromMs when given, keys and paid tools together (the budget door's call)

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
| HTTP | POST /v1/engine/spend/used |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  scope: string;
  atMs: number;
  fromMs?: number;
};
```

## Output

```ts
type Out = {
  micros: number;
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
    "fromMs": 1760000000000,
    "scope": "example"
  },
  "output": {
    "micros": 1
  }
}
```
