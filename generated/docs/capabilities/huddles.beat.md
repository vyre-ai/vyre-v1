# huddles.beat

Your page saying you are still in this huddle, every 20 seconds. When it stops for a minute you are taken out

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
| HTTP | POST /v1/huddles/beat |
| MCP tool | none |
| CLI | none |
| Emits | huddle.speaking |

## Input

```ts
type In = {
  huddleId: string;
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
    "huddleId": "hud_a1b2c3"
  },
  "output": {
    "ok": true
  }
}
```
