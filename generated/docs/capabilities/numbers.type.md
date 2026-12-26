# numbers.type

A person types in a number that no list holds. For a name with no meaning yet, an admin's first typing makes it a company number

| | |
|---|---|
| Module | numbers |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | authority (data) when gate.after_outside(input) |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/numbers/type |
| MCP tool | numbers_type (records, deferred) |
| CLI | none |
| Emits | numbers.typed, numbers.approved |

## Input

```ts
type In = {
  name: string;
  value: number;
  on?: string;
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
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "name": "booked call",
    "on": "2026-12-01",
    "value": 1
  },
  "output": {
    "ok": true
  }
}
```
