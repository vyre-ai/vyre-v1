# numbers.dismiss

Turn down a suggested meaning (a person who manages the Space, or who suggested it)

| | |
|---|---|
| Module | numbers |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | authority (rules) when gate.after_outside(input) |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/numbers/dismiss |
| MCP tool | numbers_dismiss (records, deferred) |
| CLI | none |
| Emits | numbers.dismissed |

## Input

```ts
type In = {
  name: string;
  suggestionId: string;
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
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "name": "booked call",
    "suggestionId": "example"
  },
  "output": {
    "ok": true
  }
}
```
