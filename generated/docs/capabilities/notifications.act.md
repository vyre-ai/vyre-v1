# notifications.act

Press a notification button without opening it: Allow approves and Don't allow rejects its request, as me. A button that needs words or a screen is refused

| | |
|---|---|
| Module | notifications |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | key |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/notifications/act |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  id: string;
  action: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  done: boolean;
  action: string;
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
    "action": "Allow",
    "id": "ntf_a1b2c3",
    "idempotencyKey": "idem_1"
  },
  "output": {
    "action": "example",
    "done": true
  }
}
```
