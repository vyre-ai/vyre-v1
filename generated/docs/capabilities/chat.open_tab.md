# chat.open_tab

Open beside the chat; chat 'main' leaves a thread. offer: button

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
| HTTP | POST /v1/chat/open_tab |
| MCP tool | open_tab (chats) |
| CLI | none |
| Emits | tab.opened, message.received, thread.unarchived |

## Input

```ts
type In = {
  threadId: string;
  targetType: string;
  targetId: string;
  title?: string;
  offer?: boolean;
  why?: string;
};
```

## Output

```ts
type Out = {
  opened: boolean;
  reason?: "disabled_by_person" | "no_device" | "not_on_screen" | "not_confirmed" | "unknown_kind" | "offered";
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
    "offer": true,
    "targetId": "example",
    "targetType": "file",
    "threadId": "thr_a1b2c3",
    "title": "example",
    "why": "example"
  },
  "output": {
    "opened": true,
    "reason": "disabled_by_person"
  }
}
```
