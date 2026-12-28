# agents.fresh_start.preview

What starting fresh would remove from this Space, what stays, and where every file people kept in an agent's folder would go. Only the owner may read it, and it changes nothing

| | |
|---|---|
| Module | agents |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | member |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/agents/fresh_start/preview |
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
  space: string;
  agents: {
    go: number;
    assistants: number;
    inTrash: number;
  };
  chat: {
    chats: number;
    channels: number;
    messages: number;
  };
  memory: {
    stay: number;
    go: number;
    moveOut: number;
  };
  computers: {
    folders: number;
    people: number;
  };
  filesGo: number;
  files: Array<{
      fileId: string;
      ownerId: string;
      trashed: boolean;
      from?: string;
      to?: string;
    }>;
  backup: {
    ready: boolean;
    at?: number;
  };
  last?: {
    startedAt: number;
    doneAt?: number;
    backupId: string;
    agentsLeft: number;
    chatsLeft: number;
  };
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
    "agents": {
      "assistants": 1,
      "go": 1,
      "inTrash": 1
    },
    "backup": {
      "at": 1,
      "ready": true
    },
    "chat": {
      "channels": 1,
      "chats": 1,
      "messages": 1
    },
    "computers": {
      "folders": 1,
      "people": 1
    },
    "files": [
      {
        "fileId": "fil_a1b2c3",
        "from": "example",
        "ownerId": "usr_a1b2c3",
        "to": "example",
        "trashed": true
      }
    ],
    "filesGo": 1,
    "last": {
      "agentsLeft": 1,
      "backupId": "example",
      "chatsLeft": 1,
      "doneAt": 1,
      "startedAt": 1
    },
    "memory": {
      "go": 1,
      "moveOut": 1,
      "stay": 1
    },
    "space": "example"
  }
}
```
