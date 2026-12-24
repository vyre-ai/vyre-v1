# huddles.guest_act

Public, by a guest link: join the room, pass an offer or a candidate to another person, mute, leave, or ask again for the relay credentials. A guest never reads or writes anything else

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
| HTTP | POST /v1/huddles/guest_act |
| MCP tool | none |
| CLI | none |
| Emits | huddle.joined, huddle.left, huddle.muted, huddle.speaking, huddle.ended |

## Input

```ts
type In = {
  token: string;
  op: "join" | "signal" | "mute" | "leave" | "ice";
  name?: string;
  to?: string;
  kind?: "offer" | "answer" | "ice" | "bye";
  data?: Record<string, unknown>;
  on?: boolean;
};
```

## Output

```ts
type Out = {
  result: unknown;
};
```

## Errors

- auth.bad_credentials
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
    "kind": "offer",
    "name": "example",
    "on": true,
    "op": "join",
    "to": "example",
    "token": "example"
  },
  "output": {
    "result": {}
  }
}
```
