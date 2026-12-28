# home.opened

Mark the chat or project main chat I just opened as read and viewing, once, on the server

| | |
|---|---|
| Module | home |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/home/opened |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId?: string;
  projectId?: string;
  upto?: number;
};
```

## Output

```ts
type Out = {
  ok: boolean;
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
    "projectId": "prj_a1b2c3",
    "threadId": "thr_a1b2c3",
    "upto": 1
  },
  "output": {
    "ok": true,
    "threadId": "thr_a1b2c3"
  }
}
```
