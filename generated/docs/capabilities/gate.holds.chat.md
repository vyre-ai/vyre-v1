# gate.holds.chat

System: the chat a held call came from, to wake the agent there. Only the server may ask

| | |
|---|---|
| Module | gate |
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
| HTTP | POST /v1/gate/holds/chat |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  holdId: string;
};
```

## Output

```ts
type Out = {
  threadId?: string;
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
    "holdId": "hld_a1b2c3"
  },
  "output": {
    "threadId": "thr_a1b2c3"
  }
}
```
