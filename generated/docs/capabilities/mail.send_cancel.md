# mail.send_cancel

Undo a send that is still waiting

| | |
|---|---|
| Module | mail |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | medium |
| Resource | entity (/messageId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/mail/send_cancel |
| MCP tool | none |
| CLI | none |
| Emits | message.send_cancelled, mail_draft.saved |

## Input

```ts
type In = {
  messageId: string;
};
```

## Output

```ts
type Out = {
  messageId: string;
  status: "cancelled";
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
    "messageId": "eml_a1b2c3"
  },
  "output": {
    "messageId": "eml_a1b2c3",
    "status": "cancelled"
  }
}
```
