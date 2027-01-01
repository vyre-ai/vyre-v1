# sessions.import

Copy previewed chats of other AI apps into immutable owner-private Vyre conversations: the visible words, and each tool call of a reply with a one-line summary and the start of its result (credentials removed)

| | |
|---|---|
| Module | import |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | chats.private |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | key |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/sessions/import |
| MCP tool | sessions_import (chats) |
| CLI | none |
| Emits | sessions.imported |

## Input

```ts
type In = {
  provider: "codex" | "claude_code" | "cowork" | "grok" | "opencode" | "pi" | "hermes" | "chatgpt" | "claude_ai";
  sourceKey: string;
  consent: {
    previewedAt: number;
    confirmedAt: number;
  };
  destination?: {
    kind: "personal";
  };
  sessions: Array<{
      sourceSessionId: string;
      title?: string;
      startedAt: number;
      repo?: {
        remote?: string;
        root?: string;
      };
      messages: Array<{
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
    }>;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  imported: number;
  updated: number;
  sessions: Array<{
      conversationId: string;
      provider: "codex" | "claude_code" | "cowork" | "grok" | "opencode" | "pi" | "hermes" | "chatgpt" | "claude_ai";
      destination: {
        kind: "project" | "imported_sessions";
        projectId?: string;
        scope: "personal";
        spaceId: string;
      };
    }>;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "consent": {
      "confirmedAt": 1760000000000,
      "previewedAt": 1760000000000
    },
    "destination": {
      "kind": "personal"
    },
    "idempotencyKey": "idem_1",
    "provider": "codex",
    "sessions": [
      {
        "messages": [
          {
            "at": 1760000000000,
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
        "repo": {
          "remote": "example",
          "root": "example"
        },
        "sourceSessionId": "example",
        "startedAt": 1760000000000,
        "title": "example"
      }
    ],
    "sourceKey": "example"
  },
  "output": {
    "imported": 1,
    "sessions": [
      {
        "conversationId": "isc_a1b2c3",
        "destination": {
          "kind": "project",
          "projectId": "prj_a1b2c3",
          "scope": "personal",
          "spaceId": "spc_a1b2c3"
        },
        "provider": "codex"
      }
    ],
    "updated": 1
  }
}
```
