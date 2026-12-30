# sessions.propose_project

The owner's own AI reads one brought chat and proposes a project: a name, goals in order, open tasks and files. Nothing is made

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
| HTTP | POST /v1/sessions/propose_project |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  conversationId: string;
};
```

## Output

```ts
type Out = {
  name: string;
  goals: Array<{
      title: string;
      done: string;
    }>;
  tasks: Array<string>;
  files: Array<string>;
  made?: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- provider.unavailable
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "conversationId": "isc_a1b2c3"
  },
  "output": {
    "files": [
      "example"
    ],
    "goals": [
      {
        "done": "example",
        "title": "example"
      }
    ],
    "made": "prj_a1b2c3",
    "name": "example",
    "tasks": [
      "example"
    ]
  }
}
```
