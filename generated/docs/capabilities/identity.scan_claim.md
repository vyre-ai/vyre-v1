# identity.scan_claim

A phone scanned the picture: it gets the number to show, and nothing else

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
| HTTP | POST /v1/identity/scan_claim |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  secret: string;
  challenge: string;
  deviceName: string;
};
```

## Output

```ts
type Out = {
  scanId: string;
  state: "waiting" | "claimed" | "approved" | "done" | "ended";
  reason?: "expired" | "wrong_number" | "second_phone" | "cancelled";
  number?: string;
  expiresAt?: number;
};
```

## Errors

- auth.invalid_code
- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "challenge": "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
    "deviceName": "example",
    "secret": "example"
  },
  "output": {
    "expiresAt": 1760000000000,
    "number": "47",
    "reason": "expired",
    "scanId": "scn_a1b2c3",
    "state": "waiting"
  }
}
```
