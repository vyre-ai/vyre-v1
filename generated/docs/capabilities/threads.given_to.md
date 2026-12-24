# threads.given_to

The chats of a project that a person was given by name: they keep these when their role in the project ends. A chat you may not read is left out and not counted

| | |
|---|---|
| Module | chat |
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
| HTTP | POST /v1/threads/given_to |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  projectId: string;
  personId: string;
};
```

## Output

```ts
type Out = {
  chats: Array<{
      threadId: string;
      title?: string;
      ownerId?: string;
      youMayRemove: boolean;
    }>;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "personId": "usr_a1b2c3",
    "projectId": "prj_a1b2c3"
  },
  "output": {
    "chats": [
      {
        "ownerId": "usr_a1b2c3",
        "threadId": "thr_a1b2c3",
        "title": "example",
        "youMayRemove": true
      }
    ]
  }
}
```
