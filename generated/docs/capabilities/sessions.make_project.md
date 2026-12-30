# sessions.make_project

Make the proposed project from a brought chat: open to its owner only, the chat filed in it as its history, the goals as drafts led by the chosen agent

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
| Idempotency | key |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/sessions/make_project |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  conversationId: string;
  agentId: string;
  name: string;
  goals: Array<{
      title: string;
      done: string;
    }>;
  tasks: Array<string>;
  files: Array<string>;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  projectId: string;
  recordId: string;
  goalIds: Array<string>;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "agentId": "agt_a1b2c3",
    "conversationId": "isc_a1b2c3",
    "files": [
      "example"
    ],
    "goals": [
      {
        "done": "example",
        "title": "example"
      }
    ],
    "idempotencyKey": "idem_1",
    "name": "example",
    "tasks": [
      "example"
    ]
  },
  "output": {
    "goalIds": [
      "gol_a1b2c3"
    ],
    "projectId": "prj_a1b2c3",
    "recordId": "rec_a1b2c3"
  }
}
```
