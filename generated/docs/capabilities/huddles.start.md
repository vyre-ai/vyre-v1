# huddles.start

Open this chat's huddle, or join it.

| | |
|---|---|
| Module | huddles |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | medium |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/huddles/start |
| MCP tool | huddles_start (chats) |
| CLI | none |
| Emits | huddle.started, huddle.joined |

## Input

```ts
type In = {
  threadId: string;
  agentIds?: Array<string>;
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
  created: boolean;
  ice?: {
    servers: Array<{
        urls: Array<string>;
        username: string;
        credential: string;
      }>;
    ttl: number;
  };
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
    "agentIds": [
      "agt_a1b2c3"
    ],
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "created": true,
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
