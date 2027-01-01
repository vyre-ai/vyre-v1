# sessions.learn

What the owner's own AI account understood from the first words of their newest imported chats: what they do, and three or four pieces of work with their chats. Read once and kept until the chats change; dates and counts are Vyre's own

| | |
|---|---|
| Module | import |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | chats.private |
| Grant level | edit |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | none |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/sessions/learn |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = Record<string, unknown>;
```

## Output

```ts
type Out = {
  about: Array<string>;
  work: Array<{
      name: string;
      done?: string;
      next?: string;
      last: number;
      quiet: boolean;
      chats: Array<{
          conversationId: string;
          at: number;
          provider: "codex" | "claude_code" | "cowork" | "grok" | "opencode" | "pi" | "hermes" | "chatgpt" | "claude_ai";
          say: string;
        }>;
    }>;
  offer?: {
    work: string;
    next: string;
  };
  read: number;
  total: number;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- provider.unavailable
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {},
  "output": {
    "about": [
      "example"
    ],
    "offer": {
      "next": "example",
      "work": "example"
    },
    "read": 1,
    "total": 1,
    "work": [
      {
        "chats": [
          {
            "at": 1760000000000,
            "conversationId": "isc_a1b2c3",
            "provider": "codex",
            "say": "example"
          }
        ],
        "done": "example",
        "last": 1760000000000,
        "name": "example",
        "next": "example",
        "quiet": true
      }
    ]
  }
}
```
