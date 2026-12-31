# vault.leftover_keys.list

Keys of the caller's own removed AI accounts that are still stored and that nothing uses. A person only, never a value

| | |
|---|---|
| Module | vault |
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
| HTTP | POST /v1/vault/leftover_keys/list |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = Record<string, unknown>;
```

## Output

```ts
type Out = {
  keys: Array<{
      itemId: string;
      name: string;
      removedAt: number;
    }>;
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
  "input": {},
  "output": {
    "keys": [
      {
        "itemId": "vit_a1b2c3",
        "name": "example",
        "removedAt": 1
      }
    ]
  }
}
```
