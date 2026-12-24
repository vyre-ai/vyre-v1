# identity.scan_approve

Let the phone in by typing the number it shows; a wrong number ends the try

| | |
|---|---|
| Module | identity |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | authority (keys) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/identity/scan_approve |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  scanId: string;
  number: string;
};
```

## Output

```ts
type Out = {
  state: "waiting" | "claimed" | "approved" | "done" | "ended";
  reason?: "expired" | "wrong_number" | "second_phone" | "cancelled";
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "number": "47",
    "scanId": "scn_a1b2c3"
  },
  "output": {
    "reason": "expired",
    "state": "waiting"
  }
}
```
