# dashboard.publish

Make your draft everyone's Dashboard page; only for who manages the Space

| | |
|---|---|
| Module | dashboard |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | authority (public) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/dashboard/publish |
| MCP tool | dashboard_publish (records, deferred) |
| CLI | none |
| Emits | dashboard.published |

## Input

```ts
type In = {
  draftAt?: number;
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
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "draftAt": 1760000000000
  },
  "output": {
    "ok": true
  }
}
```
