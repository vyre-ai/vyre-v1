# terminal.command.check

May this command of an agent's own command line run now: by the same list, rules and yes as terminal.run (the engine asks before each command; an agent never calls it)

| | |
|---|---|
| Module | terminal |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | terminal.use |
| Grant level | use |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/terminal/command/check |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  command: string;
  folder?: string;
  why?: string;
};
```

## Output

```ts
type Out = {
  ok: boolean;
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
    "command": "example",
    "folder": "example",
    "why": "example"
  },
  "output": {
    "ok": true
  }
}
```
