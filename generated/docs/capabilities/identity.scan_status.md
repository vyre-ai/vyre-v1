# identity.scan_status

How a scan is going: waiting, a phone is there, let in, or ended and why

| | |
|---|---|
| Module | identity |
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
| HTTP | POST /v1/identity/scan_status |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  scanId: string;
};
```

## Output

```ts
type Out = {
  state: "waiting" | "claimed" | "approved" | "done" | "ended";
  reason?: "expired" | "wrong_number" | "second_phone" | "cancelled";
  deviceName?: string;
  expiresAt: number;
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
    "scanId": "scn_a1b2c3"
  },
  "output": {
    "deviceName": "example",
    "expiresAt": 1760000000000,
    "reason": "expired",
    "state": "waiting"
  }
}
```
