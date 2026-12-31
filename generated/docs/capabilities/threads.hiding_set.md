# threads.hiding_set

Turn hiding passwords from the AI off for one chat, or back on. Only a person, never an agent; not while the owner has it locked on

| | |
|---|---|
| Module | chat |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/threads/hiding_set |
| MCP tool | none |
| CLI | none |
| Emits | thread.updated |

## Input

```ts
type In = {
  threadId: string;
  off: boolean;
};
```

## Output

```ts
type Out = {
  hides: boolean;
  space: boolean;
  locked: boolean;
  mayTurn: boolean;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "off": true,
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "hides": true,
    "locked": true,
    "mayTurn": true,
    "space": true
  }
}
```
