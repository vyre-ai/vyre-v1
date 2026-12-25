# telephony.sms.file

Vyre-only: put a sent text into its Inbox conversation

| | |
|---|---|
| Module | telephony |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/telephony/sms/file |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  smsId: string;
};
```

## Output

```ts
type Out = {
  filed: boolean;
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
    "smsId": "sms_a1b2c3"
  },
  "output": {
    "filed": true
  }
}
```
