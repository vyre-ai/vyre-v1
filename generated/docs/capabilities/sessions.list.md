# sessions.list

List the owner's private imported chats; any other Space gives an empty list and personalOnly true. `q` keeps chats with every word in the name or what was said, with that sentence; `projectId` those in that project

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
| HTTP | POST /v1/sessions/list |
| MCP tool | sessions_list (chats) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  cursor?: string;
  limit?: number;
  q?: string;
  projectId?: string;
};
```

## Output

```ts
type Out = {
  sessions: Array<{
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
    }>;
  next?: string;
  personalOnly?: boolean;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "cursor": "example",
    "limit": 1,
    "projectId": "prj_a1b2c3",
    "q": "example"
  },
  "output": {
    "next": "example",
    "personalOnly": true,
    "sessions": [
      {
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
    ]
  }
}
```
