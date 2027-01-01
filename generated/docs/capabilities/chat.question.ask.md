# chat.question.ask

Ask the person a question and wait for the answer; offer true (or Want me to) waits on nothing; under three words or only a test is refused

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
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/chat/question/ask |
| MCP tool | ask_question (chats) |
| CLI | none |
| Emits | message.received, block.waiting, thread.unarchived |

## Input

```ts
type In = {
  threadId: string;
  prompt: string;
  mode: "single" | "multi" | "free";
  options?: Array<{
      key: string;
      label: string;
      detail?: string;
    }>;
  allowOther?: boolean;
  suggested?: string;
  offer?: boolean;
  card?: {
    kind: "terminal" | "signin";
    command?: string;
    host?: "agent_computer" | "space_server" | "device";
    risk?: "read" | "change" | "danger";
    surface?: "terminal" | "browser";
    terminalId?: string;
    site?: string;
    agentId?: string;
  };
};
```

## Output

```ts
type Out = {
  blockId?: string;
  messageId: string;
  notAsked?: string;
  offer?: boolean;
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
    "allowOther": true,
    "card": {
      "agentId": "agt_a1b2c3",
      "command": "example",
      "host": "agent_computer",
      "kind": "terminal",
      "risk": "read",
      "site": "example",
      "surface": "terminal",
      "terminalId": "trm_a1b2c3"
    },
    "mode": "single",
    "offer": true,
    "options": [
      {
        "detail": "example",
        "key": "example",
        "label": "example"
      }
    ],
    "prompt": "example",
    "suggested": "example",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "blockId": "blk_a1b2c3",
    "messageId": "msg_a1b2c3",
    "notAsked": "example",
    "offer": true
  }
}
```
