# chat.waiting_line

System: leave one line under Vyre's own name in a chat where an agent has not started on a message or stopped on a task, and wake the chat's lead for the person the work is for. The words are fixed; answers told: false when no other agent leads the chat

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/chat/waiting_line |
| MCP tool | none |
| CLI | none |
| Emits | message.received |

## Input

```ts
type In = {
  threadId: string;
  agentId: string;
  name: string;
  personId: string;
  minutes: number;
  key: string;
  stopped?: boolean;
};
```

## Output

```ts
type Out = {
  told: boolean;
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
    "agentId": "agt_a1b2c3",
    "key": "example",
    "minutes": 1,
    "name": "example",
    "personId": "usr_a1b2c3",
    "stopped": true,
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "told": true
  }
}
```
