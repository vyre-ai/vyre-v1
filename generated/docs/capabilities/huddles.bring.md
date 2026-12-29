# huddles.bring

Bring a person or agent into this chat's huddle (opened if none), or a guest by email, phone or link (a guest is a send).

| | |
|---|---|
| Module | huddles |
| Version | 1 (since 1.0.0) |
| Effects | outward |
| Permission | grant only |
| Grant level | member |
| Risk | high |
| Resource | space |
| Gate | send when input.via != 'member' |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/huddles/bring |
| MCP tool | huddles_bring (chats) |
| CLI | none |
| Emits | huddle.joined, huddle.invited, huddle.speaking, huddle.started |

## Input

```ts
type In = {
  huddleId?: string;
  via: "member" | "phone" | "email" | "link";
  member?: string;
  contact?: string;
  name?: string;
};
```

## Output

```ts
type Out = {
  huddle: {
    huddleId: string;
    threadId: string;
    state: "live" | "ended";
    startedBy: string;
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
        broughtBy?: string;
        joinedAt?: number;
        leftAt?: number;
      }>;
  };
  delivery: "none" | "link" | "sent" | "queued" | "held" | "failed";
  link?: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- provider.network
- provider.unavailable
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "contact": "example",
    "huddleId": "hud_a1b2c3",
    "member": "example",
    "name": "example",
    "via": "member"
  },
  "output": {
    "delivery": "none",
    "huddle": {
      "endReason": "empty",
      "endedAt": 1760000000000,
      "floor": "example",
      "huddleId": "hud_a1b2c3",
      "parties": [
        {
          "broughtBy": "example",
          "joinedAt": 1760000000000,
          "kind": "person",
          "leftAt": 1760000000000,
          "muted": true,
          "name": "example",
          "speaking": true,
          "state": "invited",
          "who": "usr_a1b2c3"
        }
      ],
      "startedAt": 1760000000000,
      "startedBy": "example",
      "state": "live",
      "threadId": "thr_a1b2c3"
    },
    "link": "example"
  }
}
```
