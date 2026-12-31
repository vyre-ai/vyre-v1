# terminal.file.get

Bring a file from the person's computer into Files, only if they asked

| | |
|---|---|
| Module | terminal |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | terminal.use |
| Grant level | use |
| Risk | high |
| Resource | space |
| Gate | approve when terminal.file_in_asks(input) |
| Idempotency | key |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/terminal/file/get |
| MCP tool | terminal_file_get (terminal) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  path: string;
  computer?: string;
  folderId?: string;
  agentId?: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  fileId: string;
  name: string;
  size: number;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.needs_approval
- permission.no_grant
- permission.role_lacks_permission
- provider.unavailable
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "agentId": "agt_a1b2c3",
    "computer": "example",
    "folderId": "fld_a1b2c3",
    "idempotencyKey": "idem_1",
    "path": "example"
  },
  "output": {
    "fileId": "fil_a1b2c3",
    "name": "example",
    "size": 1
  }
}
```
