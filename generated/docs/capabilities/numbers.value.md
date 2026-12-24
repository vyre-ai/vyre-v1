# numbers.value

The number itself, worked out from the company's rule. When it is not known the answer says why, or asks where it lives: say that to the person, never fill in a number

| | |
|---|---|
| Module | numbers |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | member |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/numbers/value |
| MCP tool | numbers_value (records) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  name: string;
  from?: string;
  to?: string;
  mine?: boolean;
};
```

## Output

```ts
type Out = {
  known: boolean;
  value?: number;
  currency?: string;
  asOf?: string;
  meaning?: "company" | "yours";
  sentence?: string;
  version?: number;
  ask?: string;
  why?: string;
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
    "from": "2026-12-01",
    "mine": true,
    "name": "booked call",
    "to": "2026-12-01"
  },
  "output": {
    "asOf": "2026-12-01",
    "ask": "example",
    "currency": "example",
    "known": true,
    "meaning": "company",
    "sentence": "A call the client agreed to, counted on the day of the call",
    "value": 1,
    "version": 1,
    "why": "example"
  }
}
```
