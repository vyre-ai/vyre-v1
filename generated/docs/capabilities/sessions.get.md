# sessions.get

Read an imported session the signed-in person owns, whole or a page

| | |
|---|---|
| Module | import |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | chats.private |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/sessions/get |
| MCP tool | sessions_get (chats) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  conversationId: string;
  before?: number;
};
```

## Output

```ts
type Out = {
  session: {
    conversationId: string;
    provider: "codex" | "claude_code" | "cowork" | "grok" | "opencode" | "pi" | "hermes" | "chatgpt" | "claude_ai";
    sourceKey: string;
    sourceSessionId: string;
    title: string;
    startedAt: number;
    importedAt: number;
    projectId?: string;
    continuedThreadId?: string;
    archived?: boolean;
    snippet?: string;
    messageId?: string;
    messageAt?: number;
  };
  messages: Array<{
      messageId: string;
      sourceMessageId: string;
      role: "user" | "assistant";
      text: string;
      at: number;
      tools?: Array<{
          id: string;
          name: string;
          summary: string;
          ok?: boolean;
          output?: string;
        }>;
    }>;
  before?: number;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "before": 1,
    "conversationId": "isc_a1b2c3"
  },
  "output": {
    "before": 1,
    "messages": [
      {
        "at": 1760000000000,
        "messageId": "example",
        "role": "user",
        "sourceMessageId": "example",
        "text": "example",
        "tools": [
          {
            "id": "example",
            "name": "example",
            "ok": true,
            "output": "example",
            "summary": "example"
          }
        ]
      }
    ],
    "session": {
      "archived": true,
      "continuedThreadId": "thr_a1b2c3",
      "conversationId": "isc_a1b2c3",
      "importedAt": 1760000000000,
      "messageAt": 1760000000000,
      "messageId": "example",
      "projectId": "prj_a1b2c3",
      "provider": "codex",
      "snippet": "example",
      "sourceKey": "example",
      "sourceSessionId": "example",
      "startedAt": 1760000000000,
      "title": "example"
    }
  }
}
```
