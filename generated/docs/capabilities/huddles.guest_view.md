# huddles.guest_view

Public, by a guest link: who the guest is in the room and the room, so the guest page can start. Any link that is not good gets the one refusal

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
| HTTP | POST /v1/huddles/guest_view |
| MCP tool | none |
| CLI | none |
| Emits | huddle.speaking |

## Input

```ts
type In = {
  token: string;
};
```

## Output

```ts
type Out = {
  me: unknown;
  huddle: {
    huddleId: string;
    state: "live" | "ended";
    startedAt: number;
    endedAt?: number;
    endReason?: "empty" | "ended";
    floor?: string;
    parties: Array<{
        who: string;
        kind: "person" | "agent" | "outside";
        name?: string;
        muted: boolean;
        speaking: boolean;
        state: "invited" | "in" | "left";
        joinedAt?: number;
        leftAt?: number;
      }>;
  };
  names: Record<string, string>;
};
```

## Errors

- auth.bad_credentials
- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "token": "example"
  },
  "output": {
    "huddle": {
      "endReason": "empty",
      "endedAt": 1760000000000,
      "floor": "example",
      "huddleId": "hud_a1b2c3",
      "parties": [
        {
          "joinedAt": 1760000000000,
          "kind": "person",
          "leftAt": 1760000000000,
          "muted": true,
          "name": "example",
          "speaking": true,
          "state": "invited",
          "who": "example"
        }
      ],
      "startedAt": 1760000000000,
      "state": "live"
    },
    "me": {},
    "names": {}
  }
}
```
