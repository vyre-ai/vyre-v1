# chat.messages.private_typed

The Forum only: what the person behind a post typed in their private chats, so a post more people read does not repeat it

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/chat/messages/private_typed |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId?: string;
};
```

## Output

```ts
type Out = {
  lines: Array<{
      threadId: string;
      text: string;
    }>;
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
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "lines": [
      {
        "text": "example",
        "threadId": "thr_a1b2c3"
      }
    ]
  }
}
```
