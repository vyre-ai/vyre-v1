# chat.open_tab

Open beside the chat; chat 'main' leaves a thread. why: offer only. not_confirmed: may be open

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
  why?: string;
};
```

## Output

```ts
type Out = {
  opened: boolean;
  reason?: "disabled_by_person" | "no_device" | "not_on_screen" | "not_confirmed" | "unknown_kind";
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
