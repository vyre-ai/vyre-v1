# talk.session_end

Close a Talk session: its minutes are counted once at the provider's list price, in the chat it was opened from

| | |
|---|---|
| Module | talk |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/talk/session_end |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  sessionId: string;
};
```

## Output

```ts
type Out = {
  minutes: number;
  recorded: boolean;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "sessionId": "example"
  },
  "output": {
    "minutes": 1,
    "recorded": true
  }
}
```
