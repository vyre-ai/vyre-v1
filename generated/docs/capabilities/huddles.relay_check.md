# huddles.relay_check

System: is this person still in this huddle? The Space's relay asks it at each request a device makes, so a credential stops when its owner leaves, a link is replaced or the huddle ends

| | |
|---|---|
| Module | huddles |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | member |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/huddles/relay_check |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  huddleId: string;
  who: string;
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
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "huddleId": "hud_a1b2c3",
    "who": "example"
  },
  "output": {
    "ok": true
  }
}
```
