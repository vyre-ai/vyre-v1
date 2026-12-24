# terminal.key.allow

Let one command use a saved key (terminal.run asks this itself when no rule covers the command): a person says yes, then run the same command again

| | |
|---|---|
| Module | terminal |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | terminal.use |
| Grant level | use |
| Risk | high |
| Resource | space |
| Gate | authority (keys) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | sensitive |
| Team Space only | no |
| HTTP | POST /v1/terminal/key/allow |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  command: string;
  env?: Record<string, string>;
  direct?: boolean;
  folder?: string;
  computer?: string;
  on?: string;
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
    "computer": "example",
    "direct": true,
    "env": {},
    "folder": "example",
    "on": "example"
  },
  "output": {
    "next": "example"
  }
}
```
