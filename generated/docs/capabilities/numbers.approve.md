# numbers.approve

A person who manages the Space makes a suggested meaning the company's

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
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/numbers/approve |
| MCP tool | numbers_approve (records, deferred) |
| CLI | none |
| Emits | numbers.approved |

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
  version: number;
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
    "version": 1
  }
}
```
