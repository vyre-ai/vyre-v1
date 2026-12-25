# tv.stop

Stop: this TV goes dark and needs a new code

| | |
|---|---|
| Module | tv |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | authority (public) when gate.after_outside(input) |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/tv/stop |
| MCP tool | tv_stop (records, deferred) |
| CLI | none |
| Emits | tv.changed, tv.stopped |

## Input

```ts
type In = {
  id: string;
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
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "id": "example"
  },
  "output": {
    "ok": true
  }
}
```
