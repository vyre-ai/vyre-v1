# sessions.old_work

The pieces of work that sessions.learn found in the owner's imported chats, without those they settled. It only repeats what is kept and never asks an AI; outside the Personal Space it is empty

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
| HTTP | POST /v1/sessions/old_work |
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
  "input": {},
  "output": {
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
