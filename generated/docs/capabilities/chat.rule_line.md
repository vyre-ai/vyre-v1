# chat.rule_line

The engine only: when this Space's AI rule or license stops a reply and the agent may not write in that chat, leave one line that says why

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | medium |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | none |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/chat/rule_line |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  body: string;
  turn?: {
    turnId: string;
    code: string;
    fix?: string;
    ask?: string;
    askName?: string;
  };
};
```

## Output

```ts
type Out = {
  messageId: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "body": "example",
    "threadId": "thr_a1b2c3",
    "turn": {
      "ask": "example",
      "askName": "example",
      "code": "example",
      "fix": "example",
      "turnId": "example"
    }
  },
  "output": {
    "messageId": "msg_a1b2c3"
  }
}
```
