# computers.screen.key

Press a key or combination

| | |
|---|---|
| Module | computers |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | computers.use |
| Grant level | edit |
| Risk | medium |
| Resource | computer (/computerId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/computers/screen/key |
| MCP tool | screen_key (computer) |
| CLI | none |
| Emits | computer.started |

## Input

```ts
type In = {
  computerId?: string;
  combo: string;
  step?: string;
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
- permission.no_grant
- permission.role_lacks_permission
- provider.unavailable
- timeout.deadline
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "combo": "ctrl+l",
    "computerId": "cmt_a1b2c3",
    "step": "example"
  },
  "output": {
    "ok": true
  }
}
```
