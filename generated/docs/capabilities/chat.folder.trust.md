# chat.folder.trust

Whether the person a turn acts for trusts what a chat's folder brings; not yet puts the Trust this folder card in the chat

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
| HTTP | POST /v1/chat/folder/trust |
| MCP tool | none |
| CLI | none |
| Emits | message.received, thread.updated, block.waiting |

## Input

```ts
type In = {
  threadId: string;
  folderId: string;
  agentId: string;
  items: Array<{
      kind: "skill" | "command" | "agent" | "server";
      name: string;
      detail?: string;
    }>;
};
```

## Output

```ts
type Out = {
  trusted: boolean;
  tooMany?: boolean;
  waiting?: boolean;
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
    "agentId": "agt_a1b2c3",
    "folderId": "fld_a1b2c3",
    "items": [
      {
        "detail": "example",
        "kind": "skill",
        "name": "example"
      }
    ],
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "tooMany": true,
    "trusted": true,
    "waiting": true
  }
}
```
