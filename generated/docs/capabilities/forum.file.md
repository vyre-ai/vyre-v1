# forum.file

Open one file on a post you may read

| | |
|---|---|
| Module | forum |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | member |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/forum/file |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  postId: string;
  fileId: string;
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
    "fileId": "ffl_a1b2c3",
    "postId": "pst_a1b2c3"
  },
  "output": {
    "base64": "example",
    "mime": "example",
    "name": "example"
  }
}
```
