# huddles.signal

Pass one offer, answer, candidate or goodbye from you to another person in the huddle, so your two devices can connect to each other (a mesh, up to 4 people). The room keeps nothing. delivered is how many of their open sockets got it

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
| Idempotency | none |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/huddles/signal |
| MCP tool | none |
| CLI | none |
| Emits | huddle.speaking |

## Input

```ts
type In = {
  huddleId: string;
  to: string;
  kind: "offer" | "answer" | "ice" | "bye";
  data?: Record<string, unknown>;
};
```

## Output

```ts
type Out = {
  delivered: number;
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
    "data": {},
    "huddleId": "hud_a1b2c3",
    "kind": "offer",
    "to": "usr_a1b2c3"
  },
  "output": {
    "delivered": 1
  }
}
```
