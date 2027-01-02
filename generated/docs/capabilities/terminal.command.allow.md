# terminal.command.allow

Let an agent's own command line run one command that asks first (terminal.command.check asks this itself): a person says yes, then the agent runs the same command again

| | |
|---|---|
| Module | terminal |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | terminal.use |
| Grant level | use |
| Risk | high |
| Resource | space |
| Gate | approve when terminal.is_danger(input.command) |
| Idempotency | natural |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/terminal/command/allow |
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
    "command": "example",
    "folder": "example",
    "why": "example"
  },
  "output": {
    "next": "example"
  }
}
```
