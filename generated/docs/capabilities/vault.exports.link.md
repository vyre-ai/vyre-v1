# vault.exports.link

Get the download link of your own open export; the link you had before stops working

| | |
|---|---|
| Module | vault |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/vault/exports/link |
| MCP tool | vault_exports_link (vault) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  exportId?: string;
};
```

## Output

```ts
type Out = {
  exportId: string;
  pullUrl: string;
  expiresAt: number;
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
    "exportId": "vex_a1b2c3"
  },
  "output": {
    "expiresAt": 1760000000000,
    "exportId": "vex_a1b2c3",
    "pullUrl": "https://example.com"
  }
}
```
