# sessions.imported

A local Codex or Claude Code session was copied into an immutable provenance-marked archive

| | |
|---|---|
| Module | import |
| Schema version | 1 |
| Subject | entity at /conversationId |
| Visibility | space |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | default |

## Payload

```ts
type Payload = {
  conversationId: string;
  provider: "codex" | "claude_code" | "cowork" | "grok" | "opencode" | "pi" | "hermes" | "chatgpt" | "claude_ai";
  sourceKey: string;
  projectId?: string;
  scope: "personal";
  spaceId: string;
  messages: number;
};
```
