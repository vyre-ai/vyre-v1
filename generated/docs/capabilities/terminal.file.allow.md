# terminal.file.allow

Let one file be moved that an ask-first terminal rule covers (terminal.file.get and terminal.file.put ask this themselves): a person says yes, then run the same move again

| | |
|---|---|
| Module | terminal |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | terminal.use |
| Grant level | use |
| Risk | high |
| Resource | space |
| Gate | approve when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/terminal/file/allow |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  direction: "get" | "put";
  path: string;
  computer?: string;
  fileId?: string;
};
```

## Output

```ts
type Out = {
  next: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.needs_approval
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "computer": "example",
    "direction": "get",
    "fileId": "fil_a1b2c3",
    "path": "example"
  },
  "output": {
    "next": "example"
  }
}
```
