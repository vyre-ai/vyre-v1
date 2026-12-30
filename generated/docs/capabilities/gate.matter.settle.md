# gate.matter.settle

System: how a send ended, for the matter it took. Only the server may call it

| | |
|---|---|
| Module | gate |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/gate/matter/settle |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  attempt: string;
  outcome: "sent" | "free" | "waiting" | "dropped";
  taskId?: string;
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
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "attempt": "example",
    "outcome": "sent",
    "taskId": "tsk_a1b2c3"
  },
  "output": {
    "ok": true
  }
}
```
