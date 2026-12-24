# terminal.workspace_list

Everything an agent or a project has open: terminals, background jobs, open ports and browser tabs, each with whose it is, the chat it is for, and why it stays or when it closes. Never wakes a computer

| | |
|---|---|
| Module | terminal |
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
| HTTP | POST /v1/terminal/workspace_list |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  agentId?: string;
  projectId?: string;
};
```

## Output

```ts
type Out = {
  rows: Array<{
      kind: "terminal" | "job" | "server" | "tab";
      id: string;
      name: string;
      agentId: string;
      personId?: string;
      threadId?: string;
      projectId?: string;
      where?: "shared" | "own";
      lastUsedAt?: number;
      stays?: "person" | "running" | "watched" | "held" | "waiting" | "typed" | "in_front" | "busy";
      closesAt?: number;
    }>;
};
```

## Errors

- internal.unavailable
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
    "agentId": "agt_a1b2c3",
    "projectId": "prj_a1b2c3"
  },
  "output": {
    "rows": [
      {
        "agentId": "agt_a1b2c3",
        "closesAt": 1760000000000,
        "id": "example",
        "kind": "terminal",
        "lastUsedAt": 1760000000000,
        "name": "example",
        "personId": "example",
        "projectId": "prj_a1b2c3",
        "stays": "person",
        "threadId": "example",
        "where": "shared"
      }
    ]
  }
}
```
