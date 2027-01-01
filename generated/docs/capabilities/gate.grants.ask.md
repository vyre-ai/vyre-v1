# gate.grants.ask

What a person asks for in their own message: one single-use grant per act and target, read from their words by the server before the turn starts

| | |
|---|---|
| Module | gate |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | authority (rules) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/gate/grants/ask |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  messageId: string;
  asked: Array<{
      act: "send" | "post" | "pay" | "delete" | "transfer" | "enroll_node" | "connection_change" | "push_protected" | "secret_export" | "site_promote" | "deploy" | "signature_send" | "spend_raise" | "signin_change" | "admit" | "authority" | "access" | "install" | "approve" | "github_approval" | "agent_erase";
      target: string;
    }>;
  links?: Array<string>;
  stopped?: Array<string>;
  named?: Array<string>;
  changes?: Array<string>;
  ends?: "none" | "sent" | "all";
  takeBack?: boolean;
  callsOff?: "jobs" | "here";
  waiting?: Array<string>;
  movedFrom?: string;
  pressed?: boolean;
  card?: boolean;
  since?: number;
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

## Example

```json
{
  "name": "example",
  "input": {
    "asked": [
      {
        "act": "send",
        "target": "example"
      }
    ],
    "callsOff": "jobs",
    "card": true,
    "changes": [
      "example"
    ],
    "ends": "none",
    "links": [
      "example"
    ],
    "messageId": "msg_a1b2c3",
    "movedFrom": "thr_a1b2c3",
    "named": [
      "example"
    ],
    "pressed": true,
    "since": 1760000000000,
    "stopped": [
      "example"
    ],
    "takeBack": true,
    "threadId": "thr_a1b2c3",
    "waiting": [
      "msg_a1b2c3"
    ]
  },
  "output": {
    "ok": true
  }
}
```
