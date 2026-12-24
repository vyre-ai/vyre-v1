# tv.code

Host only: a TV with no sign-in asks for a code to show and a key of its own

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
| HTTP | POST /v1/tv/code |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  from?: string;
};
```

## Output

```ts
type Out = {
  code: string;
  secret: string;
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
    "from": "example"
  },
  "output": {
    "code": "example",
    "secret": "example"
  }
}
```
