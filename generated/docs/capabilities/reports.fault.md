# reports.fault

Count one failure of Vyre's own: an action id and an error code, one task for the admins

| | |
|---|---|
| Module | reports-client |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | none |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/reports/fault |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  action: string;
  code: string;
  traceId?: string;
};
```

## Output

```ts
type Out = {
  count: number;
  taskId?: string;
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
    "action": "files.write",
    "code": "internal.unexpected",
    "traceId": "0123456789abcdef0123456789abcdef"
  },
  "output": {
    "count": 1,
    "taskId": "tsk_a1b2c3"
  }
}
```
