# terminal.file.put

Put a Vyre file on the person's computer as a new file (never over one), only if they asked

| | |
|---|---|
| Module | terminal |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | terminal.use |
| Grant level | use |
| Risk | high |
| Resource | space |
| Gate | approve when gate.after_outside(input) |
| Idempotency | key |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/terminal/file/put |
| MCP tool | terminal_file_put (terminal) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  fileId: string;
  path: string;
  computer?: string;
  agentId?: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  path: string;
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
    "fileId": "fil_a1b2c3",
    "idempotencyKey": "idem_1",
    "path": "example"
  },
  "output": {
    "path": "example",
    "size": 1
  }
}
```
