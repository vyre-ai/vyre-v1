# files.upload_drop

Delete bytes the caller uploaded and has not filed: the person took the file away before sending it

| | |
|---|---|
| Module | files |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | files.write |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/files/upload_drop |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  blobId: string;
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
- permission.role_lacks_permission
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "blobId": "blb_a1b2c3"
  },
  "output": {
    "ok": true
  }
}
```
