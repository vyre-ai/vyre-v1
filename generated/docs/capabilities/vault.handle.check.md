# vault.handle.check

Is this an item the caller may use, and does it allow hosts a sandbox may send it to? Nothing is recorded as a use

| | |
|---|---|
| Module | vault |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | use |
| Risk | low |
| Resource | vault_item (/item) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/vault/handle/check |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  item: string;
};
```

## Output

```ts
type Out = {
  exists: boolean;
  allowsHosts: boolean;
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
    "item": "Dana_Lawmatics"
  },
  "output": {
    "allowsHosts": true,
    "exists": true
  }
}
```
