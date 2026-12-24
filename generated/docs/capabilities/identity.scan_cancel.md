# identity.scan_cancel

Close the picture: it lets nobody in any more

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
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/identity/scan_cancel |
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
    "scanId": "scn_a1b2c3"
  },
  "output": {
    "ok": true
  }
}
```
