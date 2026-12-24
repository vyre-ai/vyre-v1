# tv.pair

Let in the TV that shows this code

| | |
|---|---|
| Module | tv |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | member |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/tv/pair |
| MCP tool | none |
| CLI | none |
| Emits | tv.changed, tv.paired |

## Input

```ts
type In = {
  code: string;
};
```

## Output

```ts
type Out = {
  id: string;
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
    "code": "example"
  },
  "output": {
    "id": "example"
  }
}
```
