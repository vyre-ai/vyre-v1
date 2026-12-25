# esign.invite_next

Server only: email the next signer when their turn comes

| | |
|---|---|
| Module | esign |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | comms.shared_send |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | key |
| Offline | online |
| Audit | none |
| Team Space only | yes |
| HTTP | POST /v1/esign/invite_next |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  envelopeId: string;
  pass: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  mailed: number;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.needs_team
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "envelopeId": "env_a1b2c3",
    "idempotencyKey": "idem_1",
    "pass": "example"
  },
  "output": {
    "mailed": 1
  }
}
```
