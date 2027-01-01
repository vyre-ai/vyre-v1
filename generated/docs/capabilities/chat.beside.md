# chat.beside

What is open beside the chat; close: one you opened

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
| HTTP | POST /v1/chat/beside |
| MCP tool | beside (chats) |
| CLI | none |
| Emits | message.received, thread.unarchived, tab.opened |

## Input

```ts
type In = {
  threadId: string;
  close?: string;
};
```

## Output

```ts
type Out = {
  onScreen: boolean;
  beside: Array<{
      targetType: string;
      targetId: string;
      title?: string;
      yours: boolean;
    }>;
  closed?: boolean;
  reason?: "not_on_screen" | "not_confirmed" | "not_there" | "not_yours";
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
    "close": "example",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "beside": [
      {
        "targetId": "example",
        "targetType": "example",
        "title": "example",
        "yours": true
      }
    ],
    "closed": true,
    "onScreen": true,
    "reason": "not_on_screen"
  }
}
```
