# huddles.read_reply

Read an agent's written reply aloud in the huddle, once.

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
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/huddles/read_reply |
| MCP tool | none |
| CLI | none |
| Emits | huddle.speaking, huddle.left |

## Input

```ts
type In = {
  huddleId: string;
  messageId: string;
};
```

## Output

```ts
type Out = {
  spoke: boolean;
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
    "messageId": "msg_a1b2c3"
  },
  "output": {
    "spoke": true
  }
}
```
