# terminal.app.look

What an app on the person's computer offers: commands, script words, files, links; no name lists all. Look first, then terminal_run

| | |
|---|---|
| Module | terminal |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | terminal.use |
| Grant level | use |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/terminal/app/look |
| MCP tool | terminal_app (terminal) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  name?: string;
  computer?: string;
  agentId?: string;
};
```

## Output

```ts
type Out = {
  text: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- provider.unavailable
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "agentId": "agt_a1b2c3",
    "computer": "example",
    "name": "example"
  },
  "output": {
    "text": "example"
  }
}
```
