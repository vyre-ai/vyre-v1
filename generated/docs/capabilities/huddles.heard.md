# huddles.heard

Post one sentence said aloud in the huddle, as your own message, to whoever you spoke to.

| | |
|---|---|
| Module | huddles |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | key |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/huddles/heard |
| MCP tool | none |
| CLI | none |
| Emits | huddle.speaking |

## Input

```ts
type In = {
  huddleId: string;
  text: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  messageId: string;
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
    "huddleId": "hud_a1b2c3",
    "idempotencyKey": "idem_1",
    "text": "example"
  },
  "output": {
    "messageId": "msg_a1b2c3"
  }
}
```
