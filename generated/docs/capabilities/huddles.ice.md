# huddles.ice

The Space's own relay for your devices in this huddle: servers, a short-lived user name and password, and how long they last. Ask again before they run out. Empty when this Space has no relay to give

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
| HTTP | POST /v1/huddles/ice |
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
  ice: {
    servers: Array<{
        urls: Array<string>;
        username: string;
        credential: string;
      }>;
    ttl: number;
  } | null;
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
    "ice": {
      "servers": [
        {
          "credential": "example",
          "urls": [
            "example"
          ],
          "username": "example"
        }
      ],
      "ttl": 1
    }
  }
}
```
