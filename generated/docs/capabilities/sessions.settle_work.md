# sessions.settle_work

Leave these imported chats out of the owner's old work: they made a project of it, or do not want to see it

| | |
|---|---|
| Module | import |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | chats.private |
| Grant level | edit |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/sessions/settle_work |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  conversationIds: Array<string>;
};
```

## Output

```ts
type Out = {
  settled: boolean;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "conversationIds": [
      "isc_a1b2c3"
    ]
  },
  "output": {
    "settled": true
  }
}
```
