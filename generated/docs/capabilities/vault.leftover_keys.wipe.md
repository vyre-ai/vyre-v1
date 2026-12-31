# vault.leftover_keys.wipe

Erase the stored keys of removed AI accounts that the person was shown and pressed for. Refused whole if any of them is in use. Never an agent

| | |
|---|---|
| Module | vault |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | delete when actor.kind != 'person' |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/vault/leftover_keys/wipe |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  itemIds: Array<string>;
};
```

## Output

```ts
type Out = {
  wiped: number;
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
    "itemIds": [
      "vit_a1b2c3"
    ]
  },
  "output": {
    "wiped": 1
  }
}
```
