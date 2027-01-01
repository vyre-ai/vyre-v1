# sites.chat_viewing

The app says a chat is open (every 30 s), and what it opened for an agent

| | |
|---|---|
| Module | sites |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/sites/chat_viewing |
| MCP tool | sites_chat_viewing (sites) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  opened?: string;
  beside?: Array<{
      targetType: string;
      targetId: string;
      title?: string;
      byAgent?: boolean;
    }>;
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
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "beside": [
      {
        "byAgent": true,
        "targetId": "example",
        "targetType": "example",
        "title": "example"
      }
    ],
    "opened": "example",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "ok": true
  }
}
```
