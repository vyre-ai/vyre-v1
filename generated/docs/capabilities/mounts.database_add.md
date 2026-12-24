# mounts.database_add

Connect a Postgres database as a drive; its address comes from a Vault item

| | |
|---|---|
| Module | mounts |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | authority (keys) when gate.by_actor(input) |
| Idempotency | key |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/mounts/database_add |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  into: string;
  name: string;
  vaultItem: string;
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  databaseId: string;
};
```

## Errors

- internal.unavailable
- internal.unexpected
- permission.above_clearance
- permission.no_grant
- provider.network
- provider.unavailable
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "idempotencyKey": "idem_1",
    "into": "fld_a1b2c3",
    "name": "example",
    "vaultItem": "example"
  },
  "output": {
    "databaseId": "example"
  }
}
```
