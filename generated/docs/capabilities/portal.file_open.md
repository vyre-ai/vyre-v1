# portal.file_open

System: the file behind a file link, checked again when it is opened. Only the host calls it, for /portal/files/<token>

| | |
|---|---|
| Module | portal |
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
| HTTP | POST /v1/portal/file_open |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  token: string;
};
```

## Output

```ts
type Out = {
  name: string;
  mime: string;
  base64: string;
};
```

## Errors

- auth.invalid_code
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
    "token": "example"
  },
  "output": {
    "base64": "example",
    "mime": "example",
    "name": "example"
  }
}
```
